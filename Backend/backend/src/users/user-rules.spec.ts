import {
  accountChangeRefusal,
  enabledStatus,
  hashInvitationToken,
  INVITATION_LIFETIME_HOURS,
  invitationExpiry,
  linkProblem,
  newInvitationToken,
  removesLastAdmin,
  TOKEN_PATTERN,
} from './user-rules.js';

// Phase 4A (repository owner, 2026-12-01): staff accounts and invitation links.

describe('invitation tokens', () => {
  it('are random, URL-safe and 256 bits long', () => {
    const tokens = new Set(Array.from({ length: 50 }, newInvitationToken));
    expect(tokens.size).toBe(50);
    for (const token of tokens) expect(token).toMatch(TOKEN_PATTERN);
  });

  it('are stored only as a SHA-256 hash that does not contain the token', () => {
    const token = newInvitationToken();
    const hash = hashInvitationToken(token);
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(hash).not.toContain(token);
    expect(hashInvitationToken(token)).toBe(hash);
    expect(hashInvitationToken(newInvitationToken())).not.toBe(hash);
  });

  it('expire after 24 hours', () => {
    expect(INVITATION_LIFETIME_HOURS).toBe(24);
    const now = new Date('2026-12-01T10:00:00Z');
    expect(invitationExpiry(now).toISOString()).toBe(
      '2026-12-02T10:00:00.000Z',
    );
  });
});

describe('link problems', () => {
  const now = new Date('2026-12-01T10:00:00Z');
  const fresh = {
    purpose: 'setup' as const,
    usedAt: null,
    revokedAt: null,
    expiresAt: new Date('2026-12-02T10:00:00Z'),
  };

  it('accepts a fresh setup link for an invited account', () => {
    expect(linkProblem(fresh, 'invited', now)).toBeNull();
  });

  it('accepts a fresh reset link for an active account', () => {
    expect(
      linkProblem({ ...fresh, purpose: 'reset' }, 'active', now),
    ).toBeNull();
  });

  it.each([
    [{ ...fresh, usedAt: now }, 'invited', 'used'],
    [{ ...fresh, revokedAt: now }, 'invited', 'revoked'],
    [{ ...fresh, expiresAt: now }, 'invited', 'expired'],
    [fresh, 'active', 'account'],
    [fresh, 'disabled', 'account'],
    [{ ...fresh, purpose: 'reset' as const }, 'invited', 'account'],
    [{ ...fresh, purpose: 'reset' as const }, 'disabled', 'account'],
  ] as const)('%j for a %s account → %s', (link, status, expected) => {
    expect(linkProblem(link, status, now)).toBe(expected);
  });
});

describe('who may change an account', () => {
  const admin = { actorId: 1, actorRoles: ['admin'] };
  const manager = { actorId: 2, actorRoles: ['management'] };

  it('lets management manage non-admin staff', () => {
    expect(
      accountChangeRefusal({
        ...manager,
        targetId: 5,
        targetRoles: ['sales'],
        nextRoles: ['sales', 'operations'],
      }),
    ).toBeNull();
    expect(
      accountChangeRefusal({
        ...manager,
        targetId: null,
        targetRoles: [],
        nextRoles: ['finance'],
      }),
    ).toBeNull();
  });

  it('keeps the admin role and admin accounts for administrators', () => {
    expect(
      accountChangeRefusal({
        ...manager,
        targetId: null,
        targetRoles: [],
        nextRoles: ['admin'],
      }),
    ).toContain('Only an administrator');
    expect(
      accountChangeRefusal({
        ...manager,
        targetId: 1,
        targetRoles: ['admin'],
        disabling: true,
      }),
    ).toContain('Only an administrator');
    expect(
      accountChangeRefusal({
        ...admin,
        targetId: 7,
        targetRoles: ['admin'],
        nextRoles: ['sales'],
      }),
    ).toBeNull();
  });

  it('never lets anyone change their own roles or disable themselves', () => {
    expect(
      accountChangeRefusal({
        ...admin,
        targetId: 1,
        targetRoles: ['admin'],
        nextRoles: ['admin', 'finance'],
      }),
    ).toContain('own roles');
    expect(
      accountChangeRefusal({
        ...manager,
        targetId: 2,
        targetRoles: ['management'],
        disabling: true,
      }),
    ).toContain('own account');
    // Sending one's own unchanged roles (for example with a name change) is fine.
    expect(
      accountChangeRefusal({
        ...admin,
        targetId: 1,
        targetRoles: ['admin'],
        nextRoles: ['admin'],
      }),
    ).toBeNull();
  });
});

describe('the last active administrator', () => {
  const lastAdmin = {
    targetStatus: 'active' as const,
    targetRoles: ['admin'],
    otherActiveAdmins: 0,
  };

  it('cannot be disabled or lose the admin role', () => {
    expect(removesLastAdmin({ ...lastAdmin, disabling: true })).toBe(true);
    expect(removesLastAdmin({ ...lastAdmin, nextRoles: ['management'] })).toBe(
      true,
    );
  });

  it('can be changed when another administrator is active', () => {
    expect(
      removesLastAdmin({ ...lastAdmin, otherActiveAdmins: 1, disabling: true }),
    ).toBe(false);
  });

  it('ignores changes that keep the admin role, and non-active accounts', () => {
    expect(
      removesLastAdmin({ ...lastAdmin, nextRoles: ['admin', 'finance'] }),
    ).toBe(false);
    expect(
      removesLastAdmin({
        ...lastAdmin,
        targetStatus: 'invited',
        disabling: true,
      }),
    ).toBe(false);
  });
});

describe('re-enabling', () => {
  it('returns to active with a password, otherwise to invited', () => {
    expect(enabledStatus(true)).toBe('active');
    expect(enabledStatus(false)).toBe('invited');
  });
});
