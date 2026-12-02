import { INestApplication } from '@nestjs/common';
import type { Server } from 'node:http';
import request from 'supertest';
import { db } from '../src/prisma/db.js';
import { seedDemo } from '../src/seed/demo.js';
import { seedSetup } from '../src/seed/setup.js';
import {
  ADMIN,
  createTestApp,
  DEMO_PASSWORD,
  resetDatabase,
} from './support/app.js';

// Phase 4A (repository owner, 2026-12-01): staff accounts, roles and one-time setup links.

const OPERATIONS = 'a.wanjiru@freight-demo.example';
const SALES = 'b.otieno@freight-demo.example';
const FINANCE = 'f.mwende@freight-demo.example';
const MANAGEMENT = 'g.nduta@freight-demo.example';
const NEW_PASSWORD = 'a long new password 1';

interface Issued {
  user: { id: number; email: string; status: string; roles: string[] };
  invitation: { token: string; purpose: string; expiresAt: string };
}

describe('Staff accounts and setup links (e2e)', () => {
  let app: INestApplication<Server>;
  const tokens: Record<string, string> = {};
  let adminId: number;

  const api = (token?: string) => {
    const agent = request(app.getHttpServer());
    const withAuth = (test: request.Test) =>
      token ? test.set('Authorization', `Bearer ${token}`) : test;
    return {
      get: (path: string) => withAuth(agent.get(`/api${path}`)),
      post: (path: string, body: object = {}) =>
        withAuth(agent.post(`/api${path}`)).send(body),
      patch: (path: string, body: object) =>
        withAuth(agent.patch(`/api${path}`)).send(body),
    };
  };
  const admin = () => api(tokens.admin);
  const management = () => api(tokens.management);

  const signIn = (email: string, password: string) =>
    request(app.getHttpServer())
      .post('/api/auth/login')
      .send({ email, password });

  let counter = 0;
  const invite = async (roles: string[] = ['sales'], by = admin()) => {
    counter += 1;
    return (
      await by
        .post('/users', {
          email: `New.Person${counter}@Freight-Demo.example`,
          name: `New Person ${counter}`,
          roles,
        })
        .expect(201)
    ).body as Issued;
  };

  /** An invited account that has set its password, with a signed-in session. */
  const activeAccount = async (roles: string[] = ['sales']) => {
    const issued = await invite(roles);
    await api()
      .post(`/auth/links/${issued.invitation.token}`, {
        password: NEW_PASSWORD,
      })
      .expect(200);
    const login = await signIn(issued.user.email, NEW_PASSWORD).expect(200);
    return { ...issued, session: login.body.accessToken as string };
  };

  beforeAll(async () => {
    app = await createTestApp();
    await resetDatabase();
    await seedSetup(db, ADMIN);
    await seedDemo(db, DEMO_PASSWORD);
    const token = async (email: string, password: string) =>
      (await signIn(email, password).expect(200)).body.accessToken as string;
    tokens.admin = await token(ADMIN.email, ADMIN.password);
    tokens.management = await token(MANAGEMENT, DEMO_PASSWORD);
    tokens.sales = await token(SALES, DEMO_PASSWORD);
    tokens.operations = await token(OPERATIONS, DEMO_PASSWORD);
    tokens.finance = await token(FINANCE, DEMO_PASSWORD);
    adminId = (await db.orm.public.User.where({ email: ADMIN.email }).first())!
      .id;
  });

  afterAll(async () => {
    await app.close();
  });

  describe('access', () => {
    it('is for administrators and management only', async () => {
      await api().get('/users').expect(401);
      for (const role of ['sales', 'operations', 'finance']) {
        await api(tokens[role]).get('/users').expect(403);
        await api(tokens[role])
          .post('/users', { email: 'x@y.example', name: 'X', roles: ['sales'] })
          .expect(403);
      }
      await admin().get('/users').expect(200);
      const list = await management().get('/users').expect(200);
      expect(list.body.items.length).toBeGreaterThanOrEqual(5);
      expect(JSON.stringify(list.body)).not.toContain('passwordHash');
      const roles = await management().get('/users/roles').expect(200);
      expect(roles.body.map((r: { code: string }) => r.code)).toEqual([
        'admin',
        'management',
        'finance',
        'operations',
        'sales',
      ]);
    });
  });

  describe('invitations', () => {
    it('creates an invited account with a one-time link stored only as a hash', async () => {
      const issued = await invite(['sales', 'operations']);
      expect(issued.user.status).toBe('invited');
      expect(issued.user.email).toBe(
        `new.person${counter}@freight-demo.example`,
      );
      expect(issued.user.roles).toEqual(['operations', 'sales']);
      expect(issued.invitation.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
      expect(issued.invitation.purpose).toBe('setup');
      const hours =
        (new Date(issued.invitation.expiresAt).getTime() - Date.now()) / 3.6e6;
      expect(hours).toBeGreaterThan(23.9);
      expect(hours).toBeLessThanOrEqual(24);

      const rows = await db.orm.public.UserInvitation.where({
        userId: issued.user.id,
      }).all();
      expect(rows).toHaveLength(1);
      expect(rows[0].tokenHash).toMatch(/^[0-9a-f]{64}$/);
      expect(rows[0].tokenHash).not.toBe(issued.invitation.token);
      // The token appears nowhere in the database: not in the link, the user or the audit log.
      const everything = JSON.stringify([
        rows,
        await db.orm.public.User.first({ id: issued.user.id }),
        await db.orm.public.AuditLog.all(),
      ]);
      expect(everything).not.toContain(issued.invitation.token);
      // And the account view shows only that a link is open.
      const view = await admin().get(`/users/${issued.user.id}`).expect(200);
      expect(view.body.pendingLink.purpose).toBe('setup');
      expect(JSON.stringify(view.body)).not.toContain(issued.invitation.token);
    });

    it('cannot sign in until the password is set; the link then works once', async () => {
      const issued = await invite();
      await signIn(issued.user.email, NEW_PASSWORD).expect(401);

      const preview = await api()
        .get(`/auth/links/${issued.invitation.token}`)
        .expect(200);
      expect(preview.body).toMatchObject({
        email: issued.user.email,
        purpose: 'setup',
      });
      expect(Object.keys(preview.body).sort()).toEqual([
        'email',
        'expiresAt',
        'name',
        'purpose',
      ]);

      const short = await api()
        .post(`/auth/links/${issued.invitation.token}`, { password: 'short' })
        .expect(400);
      expect(short.body.details[0].field).toBe('password');

      await api()
        .post(`/auth/links/${issued.invitation.token}`, {
          password: NEW_PASSWORD,
        })
        .expect(200);
      const login = await signIn(issued.user.email, NEW_PASSWORD).expect(200);
      // Setting the password never changes roles.
      expect(login.body.user.roles).toEqual(['sales']);

      const reused = await api()
        .post(`/auth/links/${issued.invitation.token}`, {
          password: 'another long password',
        })
        .expect(409);
      expect(reused.body.message).toContain('already been used');
      const audit = await db.orm.public.AuditLog.where({
        entityType: 'User',
        entityId: issued.user.id,
      })
        .orderBy((a) => a.id.asc())
        .all();
      expect(audit.map((a) => a.action)).toEqual(['create', 'account_setup']);
      expect(audit[1].actorUserId).toBe(issued.user.id);
    });

    it('refuses unknown, malformed and expired links', async () => {
      await api().get('/auth/links/not-a-token').expect(404);
      await api()
        .get(`/auth/links/${'A'.repeat(43)}`)
        .expect(404);
      const issued = await invite();
      await db.runtime().execute(
        db.raw.sql`
          UPDATE "UserInvitation" SET "createdAt" = now() - interval '2 days',
            "expiresAt" = now() - interval '1 day'
          WHERE "userId" = ${issued.user.id}::int
        `
          .affectedCount()
          .build(),
      );
      const expired = await api()
        .post(`/auth/links/${issued.invitation.token}`, {
          password: NEW_PASSWORD,
        })
        .expect(410);
      expect(expired.body.message).toContain('expired');
      const view = await admin().get(`/users/${issued.user.id}`).expect(200);
      expect(view.body.pendingLink).toBeNull();
      expect(view.body.lastLink.expired).toBe(true);
    });

    it('resends an invitation, which replaces the old link', async () => {
      const issued = await invite();
      const resent = (
        await admin().post(`/users/${issued.user.id}/invitation`).expect(200)
      ).body as Issued;
      expect(resent.invitation.token).not.toBe(issued.invitation.token);
      const old = await api()
        .post(`/auth/links/${issued.invitation.token}`, {
          password: NEW_PASSWORD,
        })
        .expect(409);
      expect(old.body.message).toContain('replaced');
      await api()
        .post(`/auth/links/${resent.invitation.token}`, {
          password: NEW_PASSWORD,
        })
        .expect(200);
      // An active account gets a reset link instead.
      const again = await admin()
        .post(`/users/${issued.user.id}/invitation`)
        .expect(409);
      expect(again.body.message).toContain('password reset');
    });

    it('issues password reset links for active accounts', async () => {
      const account = await activeAccount();
      const reset = (
        await admin()
          .post(`/users/${account.user.id}/password-reset`)
          .expect(200)
      ).body as Issued;
      expect(reset.invitation.purpose).toBe('reset');
      await api()
        .post(`/auth/links/${reset.invitation.token}`, {
          password: 'a different password 2',
        })
        .expect(200);
      await signIn(account.user.email, NEW_PASSWORD).expect(401);
      await signIn(account.user.email, 'a different password 2').expect(200);
      // Invited accounts get their invitation resent instead.
      const invited = await invite();
      await admin()
        .post(`/users/${invited.user.id}/password-reset`)
        .expect(409);
    });

    it('refuses a duplicate email', async () => {
      const taken = await admin()
        .post('/users', {
          email: SALES.toUpperCase(),
          name: 'Dup',
          roles: ['sales'],
        })
        .expect(409);
      expect(taken.body.details[0].field).toBe('email');
    });
  });

  describe('roles and safeguards', () => {
    it('applies role changes at once', async () => {
      const account = await activeAccount(['sales']);
      await api(account.session).get('/users').expect(403);
      await admin()
        .patch(`/users/${account.user.id}`, { roles: ['management'] })
        .expect(200);
      await api(account.session).get('/users').expect(200);
    });

    it('lets management manage staff, but not administrators or the admin role', async () => {
      const issued = await invite(['finance'], management());
      expect(issued.user.roles).toEqual(['finance']);
      await management()
        .patch(`/users/${issued.user.id}`, { roles: ['finance', 'sales'] })
        .expect(200);
      const giveAdmin = await management()
        .patch(`/users/${issued.user.id}`, { roles: ['admin'] })
        .expect(403);
      expect(giveAdmin.body.message).toContain('Only an administrator');
      await management()
        .post('/users', {
          email: 'x2@freight-demo.example',
          name: 'X',
          roles: ['admin'],
        })
        .expect(403);
      await management().post(`/users/${adminId}/disable`).expect(403);
      await management()
        .patch(`/users/${adminId}`, { name: 'Renamed' })
        .expect(403);
      await management().post(`/users/${adminId}/password-reset`).expect(403);
    });

    it('never lets anyone change their own roles or disable themselves', async () => {
      const roles = await admin()
        .patch(`/users/${adminId}`, { roles: ['admin', 'finance'] })
        .expect(403);
      expect(roles.body.message).toContain('own roles');
      await admin().post(`/users/${adminId}/disable`).expect(403);
      // A name change with the same roles is fine.
      await admin()
        .patch(`/users/${adminId}`, { name: 'Administrator', roles: ['admin'] })
        .expect(200);
    });

    it('disables at once, cancels open links and re-enables', async () => {
      const account = await activeAccount();
      const reset = (
        await admin()
          .post(`/users/${account.user.id}/password-reset`)
          .expect(200)
      ).body as Issued;
      const disabled = await admin()
        .post(`/users/${account.user.id}/disable`)
        .expect(200);
      expect(disabled.body.status).toBe('disabled');
      await api(account.session).get('/auth/me').expect(401);
      await signIn(account.user.email, NEW_PASSWORD).expect(401);
      await api()
        .post(`/auth/links/${reset.invitation.token}`, {
          password: 'whatever long one',
        })
        .expect(409);
      await admin().post(`/users/${account.user.id}/disable`).expect(409);
      const enabled = await admin()
        .post(`/users/${account.user.id}/enable`)
        .expect(200);
      expect(enabled.body.status).toBe('active');
      await signIn(account.user.email, NEW_PASSWORD).expect(200);
      // An account disabled before setting a password returns to invited.
      const invited = await invite();
      await admin().post(`/users/${invited.user.id}/disable`).expect(200);
      const back = await admin()
        .post(`/users/${invited.user.id}/enable`)
        .expect(200);
      expect(back.body.status).toBe('invited');
    });

    it('seeds the management grant once, and a removed grant stays removed', async () => {
      const grantRow = async () => {
        const [row] = await db.runtime().query(
          db.raw.sql`
            SELECT COUNT(*)::int AS "count" FROM "RolePermission" rp
            JOIN "Role" r ON r.id = rp."roleId" JOIN "Permission" p ON p.id = rp."permissionId"
            WHERE r.code = 'management' AND p.code = 'users.manage'
          `
            .returnsRow({ count: 'pg/int4@1' })
            .build(),
        );
        return row.count;
      };
      expect(await grantRow()).toBe(1);
      // An existing database from before Phase 4A: no grant and no record of applying it.
      await db.runtime().execute(
        db.raw.sql`
          DELETE FROM "RolePermission" rp USING "Role" r, "Permission" p
          WHERE r.id = rp."roleId" AND p.id = rp."permissionId"
            AND r.code = 'management' AND p.code = 'users.manage'
        `
          .affectedCount()
          .build(),
      );
      await db
        .runtime()
        .execute(
          db.raw.sql`DELETE FROM "AuditLog" WHERE "entityType" = 'SetupGrant'`
            .affectedCount()
            .build(),
        );
      await seedSetup(db, ADMIN);
      expect(await grantRow()).toBe(1);
      // An administrator later removes it: re-running the seed does not bring it back.
      await db.runtime().execute(
        db.raw.sql`
          DELETE FROM "RolePermission" rp USING "Role" r, "Permission" p
          WHERE r.id = rp."roleId" AND p.id = rp."permissionId"
            AND r.code = 'management' AND p.code = 'users.manage'
        `
          .affectedCount()
          .build(),
      );
      await seedSetup(db, ADMIN);
      expect(await grantRow()).toBe(0);
      await management().get('/users').expect(403);
      // Restore it for the remaining tests.
      await db.runtime().execute(
        db.raw.sql`
          INSERT INTO "RolePermission" ("roleId", "permissionId")
          SELECT r.id, p.id FROM "Role" r, "Permission" p
          WHERE r.code = 'management' AND p.code = 'users.manage'
        `
          .affectedCount()
          .build(),
      );
    });

    it('always keeps an active administrator when two disable each other at once', async () => {
      const second = await activeAccount(['admin']);
      const results = await Promise.all([
        admin().post(`/users/${second.user.id}/disable`),
        api(second.session).post(`/users/${adminId}/disable`),
      ]);
      expect(results.filter((r) => r.status === 200)).toHaveLength(1);
      const [row] = await db.runtime().query(
        db.raw.sql`
          SELECT COUNT(DISTINCT u.id)::int AS "count" FROM "User" u
          JOIN "UserRole" ur ON ur."userId" = u.id JOIN "Role" r ON r.id = ur."roleId"
          WHERE r.code = 'admin' AND u.status = 'active'
        `
          .returnsRow({ count: 'pg/int4@1' })
          .build(),
      );
      expect(row.count).toBe(1);
      // Put the seeded administrator back if the second one won.
      const seeded = (await db.orm.public.User.first({ id: adminId }))!;
      if (seeded.status === 'disabled') {
        await api(second.session).post(`/users/${adminId}/enable`).expect(200);
        tokens.admin = (await signIn(ADMIN.email, ADMIN.password).expect(200))
          .body.accessToken as string;
      }
    });
  });
});
