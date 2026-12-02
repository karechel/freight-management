import {
  ConflictException,
  ForbiddenException,
  GoneException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { AuditService } from '../audit/audit.service.js';
import type { Principal } from '../auth/auth.decorators.js';
import { hashPassword } from '../auth/password.js';
import { PrismaService, type Tx } from '../prisma/prisma.service.js';
import type {
  CreateUserDto,
  ListUsersQueryDto,
  UpdateUserDto,
} from './users.dto.js';
import {
  accountChangeRefusal,
  ADMIN_ROLE,
  enabledStatus,
  hashInvitationToken,
  invitationExpiry,
  LINK_PROBLEM_MESSAGES,
  linkProblem,
  newInvitationToken,
  removesLastAdmin,
  sameRoles,
  STAFF_ROLES,
  TOKEN_PATTERN,
  type InvitationPurpose,
} from './user-rules.js';

export const USERS_MANAGE = 'users.manage';

interface UserRow {
  id: number;
  email: string;
  name: string | null;
  status: 'active' | 'invited' | 'disabled';
  passwordHash: string | null;
  lastLoginAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

/** A link just issued. The token is returned once, to the person who issued it, and never stored. */
export interface IssuedLink {
  token: string;
  purpose: InvitationPurpose;
  expiresAt: Date;
}

const INVALID_LINK =
  'This link is not valid. Check that you copied the whole link, or ask an administrator for a new one.';

@Injectable()
export class UsersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async list(query: ListUsersQueryDto) {
    const { orm } = this.prisma.client;
    const users = query.status
      ? await orm.public.User.where({ status: query.status }).all()
      : await orm.public.User.all();
    const staff = users.filter((u) => u.partyId === null);
    const views = await this.views(staff);
    return {
      items: views.sort(
        (a, b) =>
          (a.name ?? a.email).localeCompare(b.name ?? b.email) || a.id - b.id,
      ),
      total: views.length,
    };
  }

  async getOne(id: number) {
    const user = await this.prisma.client.orm.public.User.first({ id });
    if (!user || user.partyId !== null) {
      throw new NotFoundException('Record not found.');
    }
    return (await this.views([user]))[0];
  }

  /** The staff roles that can be assigned, in a fixed order. */
  async roles() {
    const rows = await this.prisma.client.orm.public.Role.where((r) =>
      r.code.in([...STAFF_ROLES]),
    ).all();
    return STAFF_ROLES.map((code) => rows.find((r) => r.code === code))
      .filter((row) => row !== undefined)
      .map((row) => ({ code: row.code, name: row.name }));
  }

  /** Creates an invited account and its first setup link (valid 24 hours). */
  async create(dto: CreateUserDto, actor: Principal) {
    this.refuseIf(
      accountChangeRefusal({
        actorId: actor.id,
        actorRoles: actor.roles,
        targetId: null,
        targetRoles: [],
        nextRoles: dto.roles,
      }),
    );
    const result = await this.prisma.client.transaction(async (tx) => {
      await this.assertEmailFree(tx, dto.email);
      const now = new Date();
      const user = await tx.orm.public.User.create({
        email: dto.email,
        name: dto.name,
        passwordHash: null,
        status: 'invited',
        lastLoginAt: null,
        partyId: null,
        createdAt: now,
        updatedAt: now,
      });
      await this.setRoles(tx, user.id, [], dto.roles);
      const link = await this.issueLink(tx, user.id, 'setup', actor, now);
      await this.audit.record(tx, {
        actorUserId: actor.id,
        entityType: 'User',
        entityId: user.id,
        action: 'create',
        summary: `Staff account ${dto.email} created and invited`,
        changes: {
          after: { email: dto.email, name: dto.name, roles: dto.roles },
        },
      });
      return { id: user.id, link };
    });
    return { user: await this.getOne(result.id), invitation: result.link };
  }

  async update(id: number, dto: UpdateUserDto, actor: Principal) {
    await this.prisma.client.transaction(async (tx) => {
      const { user, roles } = await this.lockTarget(tx, id);
      const nextRoles = dto.roles;
      this.refuseIf(
        accountChangeRefusal({
          actorId: actor.id,
          actorRoles: actor.roles,
          targetId: id,
          targetRoles: roles,
          nextRoles,
        }),
      );
      if (nextRoles && !sameRoles(nextRoles, roles)) {
        await this.assertKeepsAnAdmin(tx, user, roles, { nextRoles });
      }
      if (dto.email !== undefined && dto.email !== user.email) {
        await this.assertEmailFree(tx, dto.email);
      }

      const before: Record<string, string | string[] | null> = {};
      const after: Record<string, string | string[] | null> = {};
      const patch: { email?: string; name?: string } = {};
      if (dto.email !== undefined && dto.email !== user.email) {
        patch.email = dto.email;
        before.email = user.email;
        after.email = dto.email;
      }
      if (dto.name !== undefined && dto.name !== user.name) {
        patch.name = dto.name;
        before.name = user.name;
        after.name = dto.name;
      }
      if (nextRoles && !sameRoles(nextRoles, roles)) {
        await this.setRoles(tx, id, roles, nextRoles);
        before.roles = [...roles].sort();
        after.roles = [...nextRoles].sort();
      }
      if (Object.keys(after).length === 0) return;
      await tx.orm.public.User.where({ id }).update({
        ...patch,
        updatedAt: new Date(),
      });
      await this.audit.record(tx, {
        actorUserId: actor.id,
        entityType: 'User',
        entityId: id,
        action: after.roles ? 'update_roles' : 'update',
        summary: `Staff account ${user.email} updated`,
        changes: { before, after },
      });
    });
    return this.getOne(id);
  }

  /** Disabling takes effect at once (sessions are checked on every request) and cancels links. */
  async disable(id: number, actor: Principal) {
    await this.prisma.client.transaction(async (tx) => {
      const { user, roles } = await this.lockTarget(tx, id);
      this.refuseIf(
        accountChangeRefusal({
          actorId: actor.id,
          actorRoles: actor.roles,
          targetId: id,
          targetRoles: roles,
          disabling: true,
        }),
      );
      if (user.status === 'disabled') {
        throw new ConflictException('This account is already disabled.');
      }
      await this.assertKeepsAnAdmin(tx, user, roles, { disabling: true });
      const now = new Date();
      await tx.orm.public.User.where({ id }).update({
        status: 'disabled',
        updatedAt: now,
      });
      const revoked = await this.revokeLinks(tx, id, now);
      await this.audit.record(tx, {
        actorUserId: actor.id,
        entityType: 'User',
        entityId: id,
        action: 'disable',
        summary: `Staff account ${user.email} disabled`,
        changes: {
          before: { status: user.status },
          after: { status: 'disabled', linksCancelled: revoked },
        },
      });
    });
    return this.getOne(id);
  }

  /**
   * Re-enabling returns the account to active if it already has a password, otherwise to invited
   * (its earlier links were cancelled, so a new invitation must be sent).
   */
  async enable(id: number, actor: Principal) {
    await this.prisma.client.transaction(async (tx) => {
      const { user, roles } = await this.lockTarget(tx, id);
      this.refuseIf(
        accountChangeRefusal({
          actorId: actor.id,
          actorRoles: actor.roles,
          targetId: id,
          targetRoles: roles,
        }),
      );
      if (user.status !== 'disabled') {
        throw new ConflictException('This account is not disabled.');
      }
      const status = enabledStatus(user.passwordHash !== null);
      await tx.orm.public.User.where({ id }).update({
        status,
        updatedAt: new Date(),
      });
      await this.audit.record(tx, {
        actorUserId: actor.id,
        entityType: 'User',
        entityId: id,
        action: 'enable',
        summary: `Staff account ${user.email} re-enabled`,
        changes: { before: { status: 'disabled' }, after: { status } },
      });
    });
    return this.getOne(id);
  }

  /** A new setup link for an account that has not set its password yet. The old link stops working. */
  async resendInvitation(id: number, actor: Principal) {
    return this.reissue(id, actor, 'setup');
  }

  /** A password-reset link for an active account. Earlier links stop working. */
  async passwordReset(id: number, actor: Principal) {
    return this.reissue(id, actor, 'reset');
  }

  private async reissue(
    id: number,
    actor: Principal,
    purpose: InvitationPurpose,
  ) {
    const link = await this.prisma.client.transaction(async (tx) => {
      const { user, roles } = await this.lockTarget(tx, id);
      this.refuseIf(
        accountChangeRefusal({
          actorId: actor.id,
          actorRoles: actor.roles,
          targetId: id,
          targetRoles: roles,
        }),
      );
      const needed = purpose === 'setup' ? 'invited' : 'active';
      if (user.status !== needed) {
        throw new ConflictException(
          purpose === 'setup'
            ? user.status === 'active'
              ? 'This person has already set their password. Send a password reset link instead.'
              : 'This account is disabled. Re-enable it first.'
            : user.status === 'invited'
              ? 'This person has not set a password yet. Resend the invitation instead.'
              : 'This account is disabled. Re-enable it first.',
        );
      }
      const now = new Date();
      const revoked = await this.revokeLinks(tx, id, now);
      const issued = await this.issueLink(tx, id, purpose, actor, now);
      await this.audit.record(tx, {
        actorUserId: actor.id,
        entityType: 'User',
        entityId: id,
        action:
          purpose === 'setup' ? 'resend_invitation' : 'password_reset_link',
        summary:
          purpose === 'setup'
            ? `New invitation link issued for ${user.email}`
            : `Password reset link issued for ${user.email}`,
        changes: {
          after: { expiresAt: issued.expiresAt.toISOString() },
          ...(revoked ? { linksCancelled: revoked } : {}),
        },
      });
      return issued;
    });
    return { user: await this.getOne(id), invitation: link };
  }

  /** Public: what a link is for, so the page can greet the person. Reveals nothing else. */
  async previewLink(token: string) {
    const { invitation, user } = await this.prisma.client.transaction((tx) =>
      this.findLink(tx, token, false),
    );
    return {
      email: user.email,
      name: user.name,
      purpose: invitation.purpose,
      expiresAt: invitation.expiresAt,
    };
  }

  /**
   * Public: sets the password from a link. The link is used up, every other open link for the
   * account is cancelled, and the account becomes active. Roles never change here.
   */
  async acceptLink(token: string, password: string) {
    // Hashing is slow, so it happens before the transaction.
    const passwordHash = await hashPassword(password);
    const email = await this.prisma.client.transaction(async (tx) => {
      const { invitation, user } = await this.findLink(tx, token, true);
      const now = new Date();
      await tx.orm.public.UserInvitation.where({ id: invitation.id }).update({
        usedAt: now,
      });
      await this.revokeLinks(tx, user.id, now);
      await tx.orm.public.User.where({ id: user.id }).update({
        passwordHash,
        status: 'active',
        updatedAt: now,
      });
      await this.audit.record(tx, {
        actorUserId: user.id,
        entityType: 'User',
        entityId: user.id,
        action:
          invitation.purpose === 'setup' ? 'account_setup' : 'password_reset',
        summary:
          invitation.purpose === 'setup'
            ? `${user.email} set their password and activated their account`
            : `${user.email} reset their password`,
        changes: {
          before: { status: user.status },
          after: { status: 'active' },
        },
      });
      return user.email;
    });
    return { email };
  }

  /**
   * Finds a usable link by the hash of its token, or refuses with the reason. With `lock`, the
   * link row is locked so two people cannot use the same link at once.
   */
  private async findLink(tx: Tx, token: string, lock: boolean) {
    if (!TOKEN_PATTERN.test(token)) throw new NotFoundException(INVALID_LINK);
    const tokenHash = hashInvitationToken(token);
    if (lock) {
      await tx.query(
        this.prisma.client.raw.sql`
          SELECT id FROM "UserInvitation" WHERE "tokenHash" = ${tokenHash}::text FOR UPDATE
        `
          .returnsRow({ id: 'pg/int4@1' })
          .build(),
      );
    }
    const invitation = await tx.orm.public.UserInvitation.where({
      tokenHash,
    }).first();
    if (!invitation) throw new NotFoundException(INVALID_LINK);
    const user = (await tx.orm.public.User.first({ id: invitation.userId }))!;
    const problem = linkProblem(invitation, user.status, new Date());
    if (problem === 'expired') {
      throw new GoneException(LINK_PROBLEM_MESSAGES.expired);
    }
    if (problem !== null) {
      throw new ConflictException(LINK_PROBLEM_MESSAGES[problem]);
    }
    return { invitation, user };
  }

  private async issueLink(
    tx: Tx,
    userId: number,
    purpose: InvitationPurpose,
    actor: Principal,
    now: Date,
  ): Promise<IssuedLink> {
    const token = newInvitationToken();
    const expiresAt = invitationExpiry(now);
    await tx.orm.public.UserInvitation.create({
      userId,
      purpose,
      tokenHash: hashInvitationToken(token),
      expiresAt,
      usedAt: null,
      revokedAt: null,
      createdById: actor.id,
      createdAt: now,
    });
    return { token, purpose, expiresAt };
  }

  /** Cancels every unused, uncancelled link of the account. Returns how many. */
  private async revokeLinks(tx: Tx, userId: number, now: Date) {
    const rows = await tx.query(
      this.prisma.client.raw.sql`
        UPDATE "UserInvitation"
        SET "revokedAt" = ${now.toISOString()}::timestamptz
        WHERE "userId" = ${userId}::int AND "usedAt" IS NULL AND "revokedAt" IS NULL
        RETURNING id
      `
        .returnsRow({ id: 'pg/int4@1' })
        .build(),
    );
    return rows.length;
  }

  /** Locks the account row until the transaction ends and loads it with its role codes. */
  private async lockTarget(tx: Tx, id: number) {
    await tx.query(
      this.prisma.client.raw
        .sql`SELECT id FROM "User" WHERE id = ${id}::int FOR UPDATE`
        .returnsRow({ id: 'pg/int4@1' })
        .build(),
    );
    const user = await tx.orm.public.User.first({ id });
    if (!user || user.partyId !== null) {
      throw new NotFoundException('Record not found.');
    }
    return { user, roles: await this.roleCodes(tx, id) };
  }

  /**
   * Refuses a change that would leave no active administrator. The admin role row is locked first,
   * so two such changes made at the same moment are checked one after the other.
   */
  private async assertKeepsAnAdmin(
    tx: Tx,
    user: UserRow,
    roles: string[],
    change: { nextRoles?: string[]; disabling?: boolean },
  ) {
    const { client } = this.prisma;
    await tx.query(
      client.raw
        .sql`SELECT id FROM "Role" WHERE code = ${ADMIN_ROLE}::text FOR UPDATE`
        .returnsRow({ id: 'pg/int4@1' })
        .build(),
    );
    const [row] = await tx.query(
      client.raw.sql`
        SELECT COUNT(DISTINCT u.id)::int AS "count"
        FROM "User" u
        JOIN "UserRole" ur ON ur."userId" = u.id
        JOIN "Role" r ON r.id = ur."roleId"
        WHERE r.code = ${ADMIN_ROLE}::text AND u.status = 'active' AND u.id <> ${user.id}::int
      `
        .returnsRow({ count: 'pg/int4@1' })
        .build(),
    );
    if (
      removesLastAdmin({
        targetStatus: user.status,
        targetRoles: roles,
        ...change,
        otherActiveAdmins: row.count,
      })
    ) {
      throw new ConflictException(
        'This is the only active administrator. Make someone else an administrator first.',
      );
    }
  }

  private async assertEmailFree(tx: Tx, email: string) {
    const holder = await tx.orm.public.User.where({ email }).first();
    if (holder) {
      throw new ConflictException({
        message: 'Another account already uses this email address.',
        details: [
          {
            field: 'email',
            messages: ['Another account already uses this email address.'],
          },
        ],
      });
    }
  }

  private async setRoles(
    tx: Tx,
    userId: number,
    current: string[],
    next: string[],
  ) {
    const roles = await tx.orm.public.Role.where((r) =>
      r.code.in([...new Set([...current, ...next])]),
    ).all();
    const idOf = (code: string) => roles.find((r) => r.code === code)?.id;
    for (const code of current.filter((c) => !next.includes(c))) {
      const roleId = idOf(code);
      if (roleId)
        await tx.orm.public.UserRole.where({ userId, roleId }).delete();
    }
    for (const code of next.filter((c) => !current.includes(c))) {
      const roleId = idOf(code);
      // Roles come from the seeded list; a missing one means the setup seed has not run.
      if (!roleId) {
        throw new ConflictException(
          `The role "${code}" is not set up. Run the setup seed first.`,
        );
      }
      await tx.orm.public.UserRole.create({ userId, roleId });
    }
  }

  private async roleCodes(tx: Tx, userId: number): Promise<string[]> {
    const links = await tx.orm.public.UserRole.where({ userId }).all();
    if (links.length === 0) return [];
    const roles = await tx.orm.public.Role.where((r) =>
      r.id.in(links.map((l) => l.roleId)),
    ).all();
    return roles.map((r) => r.code).sort();
  }

  /** What callers see. Never includes the password hash or any link token. */
  private async views(users: UserRow[]) {
    if (users.length === 0) return [];
    const { orm } = this.prisma.client;
    const ids = users.map((u) => u.id);
    const [links, roles, invitations] = await Promise.all([
      orm.public.UserRole.where((l) => l.userId.in(ids)).all(),
      orm.public.Role.all(),
      orm.public.UserInvitation.where((i) => i.userId.in(ids)).all(),
    ]);
    const now = Date.now();
    return users.map((user) => {
      const pending = invitations
        .filter(
          (i) =>
            i.userId === user.id &&
            i.usedAt === null &&
            i.revokedAt === null &&
            i.expiresAt.getTime() > now,
        )
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())[0];
      const lastLink = invitations
        .filter((i) => i.userId === user.id)
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())[0];
      return {
        id: user.id,
        email: user.email,
        name: user.name,
        status: user.status,
        roles: links
          .filter((l) => l.userId === user.id)
          .map((l) => roles.find((r) => r.id === l.roleId)?.code)
          .filter((code): code is string => code !== undefined)
          .sort(),
        lastLoginAt: user.lastLoginAt,
        createdAt: user.createdAt,
        updatedAt: user.updatedAt,
        /** The open link, if any: its purpose and expiry only. */
        pendingLink: pending
          ? { purpose: pending.purpose, expiresAt: pending.expiresAt }
          : null,
        /** When the latest link was issued and whether it has run out unused. */
        lastLink: lastLink
          ? {
              purpose: lastLink.purpose,
              createdAt: lastLink.createdAt,
              expired:
                lastLink.usedAt === null &&
                lastLink.revokedAt === null &&
                lastLink.expiresAt.getTime() <= now,
            }
          : null,
      };
    });
  }

  private refuseIf(refusal: string | null): void {
    if (refusal) throw new ForbiddenException(refusal);
  }
}
