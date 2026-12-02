import { createHash, randomBytes } from 'node:crypto';

// Staff accounts and invitation links (Phase 4A, repository owner, 2026-12-01). Pure rules, so
// they can be unit-tested; the users service applies them inside transactions.

/** Roles a staff account can hold. The "customer" role is for the future customer portal. */
export const STAFF_ROLES = [
  'admin',
  'management',
  'finance',
  'operations',
  'sales',
] as const;
export type StaffRole = (typeof STAFF_ROLES)[number];

export const ADMIN_ROLE = 'admin';

/** Invitation and password-reset links work for this long. */
export const INVITATION_LIFETIME_HOURS = 24;

/** 32 random bytes from Node's CSPRNG, URL-safe. The raw token is never stored. */
export function newInvitationToken(): string {
  return randomBytes(32).toString('base64url');
}

/**
 * The stored form of a token. A fast hash is enough: the token has 256 bits of entropy, so it
 * cannot be guessed, and the database never holds anything that would work as a link.
 */
export function hashInvitationToken(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}

/** Only well-formed tokens are looked up (43 base64url characters for 32 bytes). */
export const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

export function invitationExpiry(now: Date): Date {
  return new Date(now.getTime() + INVITATION_LIFETIME_HOURS * 60 * 60 * 1000);
}

export type InvitationPurpose = 'setup' | 'reset';
export type UserStatus = 'active' | 'invited' | 'disabled';

/** Why a link cannot be used, or null when it can. */
export type LinkProblem = 'used' | 'revoked' | 'expired' | 'account';

export function linkProblem(
  invitation: {
    purpose: InvitationPurpose;
    usedAt: Date | null;
    revokedAt: Date | null;
    expiresAt: Date;
  },
  userStatus: UserStatus,
  now: Date,
): LinkProblem | null {
  if (invitation.usedAt !== null) return 'used';
  if (invitation.revokedAt !== null) return 'revoked';
  if (invitation.expiresAt.getTime() <= now.getTime()) return 'expired';
  // A setup link is for an invited account; a reset link for an active one. A disabled
  // account can use neither.
  const expected: UserStatus =
    invitation.purpose === 'setup' ? 'invited' : 'active';
  if (userStatus !== expected) return 'account';
  return null;
}

export const LINK_PROBLEM_MESSAGES: Record<LinkProblem, string> = {
  used: 'This link has already been used. Sign in with your password, or ask an administrator for a new link.',
  revoked:
    'This link has been replaced by a newer one. Use the latest link you were sent, or ask an administrator for a new one.',
  expired:
    'This link has expired. Ask an administrator or manager to send you a new one.',
  account:
    'This link can no longer be used for this account. Ask an administrator for help.',
};

/** The status a re-enabled account returns to: active if it has a password, otherwise invited. */
export const enabledStatus = (hasPassword: boolean): UserStatus =>
  hasPassword ? 'active' : 'invited';

/**
 * Who may change what (repository owner, 2026-12-01): admin and management manage staff, but only
 * an administrator gives or removes the admin role or changes an administrator's account, and
 * nobody changes their own roles or disables themselves. Returns the refusal, or null.
 */
export function accountChangeRefusal(input: {
  actorId: number;
  actorRoles: readonly string[];
  targetId: number | null;
  targetRoles: readonly string[];
  nextRoles?: readonly string[];
  disabling?: boolean;
}): string | null {
  const actorIsAdmin = input.actorRoles.includes(ADMIN_ROLE);
  const self = input.targetId !== null && input.targetId === input.actorId;
  if (self && input.disabling) return 'You cannot disable your own account.';
  if (
    self &&
    input.nextRoles !== undefined &&
    !sameRoles(input.nextRoles, input.targetRoles)
  ) {
    return 'You cannot change your own roles. Ask another administrator.';
  }
  if (!actorIsAdmin && input.targetRoles.includes(ADMIN_ROLE)) {
    return "Only an administrator can change an administrator's account.";
  }
  if (!actorIsAdmin && input.nextRoles?.includes(ADMIN_ROLE)) {
    return 'Only an administrator can give the administrator role.';
  }
  return null;
}

export function sameRoles(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((role) => b.includes(role));
}

/**
 * True when this change would leave no active administrator: disabling the last one, or taking
 * the admin role from the last one.
 */
export function removesLastAdmin(input: {
  targetStatus: UserStatus;
  targetRoles: readonly string[];
  nextRoles?: readonly string[];
  disabling?: boolean;
  /** Active administrators other than the target. */
  otherActiveAdmins: number;
}): boolean {
  if (input.otherActiveAdmins > 0) return false;
  if (input.targetStatus !== 'active') return false;
  if (!input.targetRoles.includes(ADMIN_ROLE)) return false;
  if (input.disabling) return true;
  return input.nextRoles !== undefined && !input.nextRoles.includes(ADMIN_ROLE);
}
