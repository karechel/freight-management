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

// Phase 4A (repository owner, 2026-12-01): agents, suppliers, carriers and transporters, with
// separate deactivate and archive actions.

const OPERATIONS = 'a.wanjiru@freight-demo.example';
const SALES = 'b.otieno@freight-demo.example';
const MANAGEMENT = 'g.nduta@freight-demo.example';

const DAY = 24 * 60 * 60 * 1000;
const when = (days: number) => new Date(Date.now() + days * DAY).toISOString();

describe('Agents and partners (e2e)', () => {
  let app: INestApplication<Server>;
  const tokens: Record<string, string> = {};
  let customerId: number;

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
      delete: (path: string) => withAuth(agent.delete(`/api${path}`)),
    };
  };
  const admin = () => api(tokens.admin);
  const ops = () => api(tokens.operations);
  const sales = () => api(tokens.sales);
  const management = () => api(tokens.management);

  const fieldsIn = (body: { details: { field: string }[] }) =>
    body.details.map((problem) => problem.field);

  const newPartner = async (name: string, roles: string[]) =>
    (await ops().post('/parties', { name, roles }).expect(201)).body as {
      id: number;
      deactivatedAt: string | null;
    };

  const audits = async (entityId: number) =>
    (
      await db.orm.public.AuditLog.where({ entityType: 'Party', entityId })
        .orderBy((a) => a.id.asc())
        .all()
    ).map((a) => a.action);

  const booking = async (extra: object) =>
    (
      await admin()
        .post('/bookings', {
          customerId,
          mode: 'sea',
          direction: 'import',
          origin: 'Shanghai',
          destination: 'Mombasa',
          cargoSummary: 'Partner test cargo',
          plannedEtd: when(2),
          plannedEta: when(20),
          ...extra,
        })
        .expect(201)
    ).body as { reference: string };

  beforeAll(async () => {
    app = await createTestApp();
    await resetDatabase();
    await seedSetup(db, ADMIN);
    await seedDemo(db, DEMO_PASSWORD);
    const signIn = async (email: string, password: string) =>
      (
        await request(app.getHttpServer())
          .post('/api/auth/login')
          .send({ email, password })
          .expect(200)
      ).body.accessToken as string;
    tokens.admin = await signIn(ADMIN.email, ADMIN.password);
    tokens.operations = await signIn(OPERATIONS, DEMO_PASSWORD);
    tokens.sales = await signIn(SALES, DEMO_PASSWORD);
    tokens.management = await signIn(MANAGEMENT, DEMO_PASSWORD);
    customerId = (
      await admin()
        .post('/parties', {
          name: 'Partner Test Customer Ltd',
          roles: ['customer'],
        })
        .expect(201)
    ).body.id as number;
  });

  afterAll(async () => {
    await app.close();
  });

  describe('who manages partners', () => {
    it('lets operations create and edit partners, but not customers', async () => {
      const agent = await newPartner('Ops Agent Ltd', ['agent']);
      await ops()
        .patch(`/parties/${agent.id}`, { city: 'Dar es Salaam' })
        .expect(200);
      await ops()
        .post(`/parties/${agent.id}/contacts`, { name: 'Desk' })
        .expect(201);
      await ops()
        .post('/parties', { name: 'Ops Customer', roles: ['customer'] })
        .expect(403);
      await ops()
        .post('/parties', { name: 'Mixed', roles: ['customer', 'agent'] })
        .expect(403);
    });

    it('lets sales view partners but not change them', async () => {
      const carrier = await newPartner('Viewed Carrier Ltd', ['carrier']);
      await sales().get(`/parties/${carrier.id}`).expect(200);
      const list = await sales()
        .get('/parties?role=partner&limit=200')
        .expect(200);
      expect(list.body.items.map((p: { id: number }) => p.id)).toContain(
        carrier.id,
      );
      expect(
        list.body.items.every((p: { roles: string[] }) =>
          p.roles.some((r) => r !== 'customer'),
        ),
      ).toBe(true);
      await sales()
        .post('/parties', { name: 'Sales Agent', roles: ['agent'] })
        .expect(403);
      await sales().patch(`/parties/${carrier.id}`, { city: 'X' }).expect(403);
      await sales().post(`/parties/${carrier.id}/deactivate`).expect(403);
      await sales().post(`/parties/${carrier.id}/archive`).expect(403);
      await sales()
        .post(`/parties/${carrier.id}/contacts`, { name: 'X' })
        .expect(403);
    });

    it('keeps payment terms, credit limits and account status for customers', async () => {
      const refused = await admin()
        .post('/parties', {
          name: 'Billing Agent',
          roles: ['agent'],
          paymentTermsDays: 30,
          creditLimit: '1000',
        })
        .expect(400);
      expect(fieldsIn(refused.body)).toEqual([
        'paymentTermsDays',
        'creditLimit',
      ]);
      const agent = await newPartner('Status Agent', ['agent']);
      const status = await admin()
        .patch(`/parties/${agent.id}`, { accountStatus: 'on_hold' })
        .expect(400);
      expect(fieldsIn(status.body)).toEqual(['accountStatus']);
    });
  });

  describe('deactivation', () => {
    it('is allowed with ongoing work and blocks only new choices', async () => {
      const carrier = await newPartner('Busy Carrier Ltd', ['carrier']);
      const agent = await newPartner('Busy Agent Ltd', ['agent']);
      const existing = await booking({
        carrierId: carrier.id,
        agentId: agent.id,
      });
      await admin().post(`/bookings/${existing.reference}/confirm`).expect(200);

      const deactivated = await ops()
        .post(`/parties/${carrier.id}/deactivate`)
        .expect(200);
      expect(deactivated.body.deactivatedAt).not.toBeNull();
      await ops().post(`/parties/${agent.id}/deactivate`).expect(200);

      // Existing work keeps them, and continues: a shipment from the confirmed booking.
      const kept = await ops()
        .get(`/bookings/${existing.reference}`)
        .expect(200);
      expect(kept.body.carrier.id).toBe(carrier.id);
      const shipment = await ops()
        .post('/shipments', { bookingReference: existing.reference })
        .expect(201);
      expect(shipment.body.carrier.id).toBe(carrier.id);
      expect(shipment.body.agent.id).toBe(agent.id);
      // Editing that shipment without touching the carrier still works.
      await ops()
        .patch(`/shipments/${shipment.body.reference}`, {
          vesselOrFlight: 'MV Test',
        })
        .expect(200);

      // New choices are refused, with the reason.
      const newBooking = await admin()
        .post('/bookings', {
          customerId,
          carrierId: carrier.id,
          mode: 'sea',
          direction: 'import',
          origin: 'Shanghai',
          destination: 'Mombasa',
          cargoSummary: 'Refused',
        })
        .expect(409);
      expect(newBooking.body.message).toContain('deactivated');
      expect(fieldsIn(newBooking.body)).toEqual(['carrierId']);
      const quotation = await admin()
        .post('/quotations', {
          customerId,
          agentId: agent.id,
          mode: 'air',
          direction: 'export',
          origin: 'Nairobi',
          destination: 'Dubai',
          cargoSummary: 'Refused',
          issueDate: new Date().toISOString().slice(0, 10),
          validUntil: new Date(Date.now() + 10 * DAY)
            .toISOString()
            .slice(0, 10),
          lines: [
            {
              description: 'Freight',
              quantity: '1',
              unitPrice: '100',
              taxRate: '0',
            },
          ],
        })
        .expect(409);
      expect(fieldsIn(quotation.body)).toEqual(['agentId']);
      const standalone = await ops()
        .post('/shipments', {
          customerId,
          carrierId: carrier.id,
          mode: 'road',
          direction: 'import',
          origin: 'Mombasa',
          destination: 'Nairobi',
          cargoDescription: 'Refused',
          eta: when(3),
        })
        .expect(409);
      expect(fieldsIn(standalone.body)).toEqual(['carrierId']);

      // Reactivating makes them selectable again.
      const reactivated = await ops()
        .post(`/parties/${carrier.id}/reactivate`)
        .expect(200);
      expect(reactivated.body.deactivatedAt).toBeNull();
      await booking({ carrierId: carrier.id });
      expect(await audits(carrier.id)).toEqual([
        'create',
        'deactivate',
        'reactivate',
      ]);
    });

    it('can be filtered out of lists', async () => {
      const off = await newPartner('Filtered Transporter', ['transporter']);
      await ops().post(`/parties/${off.id}/deactivate`).expect(200);
      const ids = async (query: string) =>
        (
          await ops()
            .get(`/parties?role=transporter&limit=200${query}`)
            .expect(200)
        ).body.items.map((p: { id: number }) => p.id) as number[];
      expect(await ids('')).toContain(off.id);
      expect(await ids('&deactivated=exclude')).not.toContain(off.id);
      expect(await ids('&deactivated=only')).toEqual([off.id]);
    });

    it('applies to partners only, and refuses repeats', async () => {
      await ops().post(`/parties/${customerId}/deactivate`).expect(409);
      const supplier = await newPartner('Repeat Supplier', ['supplier']);
      await ops().post(`/parties/${supplier.id}/reactivate`).expect(409);
      await ops().post(`/parties/${supplier.id}/deactivate`).expect(200);
      await ops().post(`/parties/${supplier.id}/deactivate`).expect(409);
    });
  });

  describe('archiving', () => {
    it('is refused while bookings or shipments name the partner, listing them', async () => {
      const carrier = await newPartner('Archive Carrier Ltd', ['carrier']);
      const pending = await booking({ carrierId: carrier.id });
      const refused = await ops()
        .post(`/parties/${carrier.id}/archive`)
        .expect(409);
      expect(refused.body.message).toContain('cannot be archived yet');
      expect(refused.body.details).toEqual([
        {
          field: 'partnerBookings',
          messages: [
            `1 pending or confirmed booking naming it as carrier or agent: ${pending.reference}.`,
          ],
        },
      ]);
      await admin()
        .post(`/bookings/${pending.reference}/cancel`, { reason: 'Test over' })
        .expect(200);
      await ops().post(`/parties/${carrier.id}/archive`).expect(200);
    });

    it('is refused for open quotations naming the agent', async () => {
      const agent = await newPartner('Quoting Agent Ltd', ['agent']);
      const quotation = await admin()
        .post('/quotations', {
          customerId,
          agentId: agent.id,
          mode: 'air',
          direction: 'export',
          origin: 'Nairobi',
          destination: 'Dubai',
          cargoSummary: 'Open quotation',
          issueDate: new Date().toISOString().slice(0, 10),
          validUntil: new Date(Date.now() + 10 * DAY)
            .toISOString()
            .slice(0, 10),
          lines: [
            {
              description: 'Freight',
              quantity: '1',
              unitPrice: '100',
              taxRate: '0',
            },
          ],
        })
        .expect(201);
      const refused = await ops()
        .post(`/parties/${agent.id}/archive`)
        .expect(409);
      expect(fieldsIn(refused.body)).toEqual(['partnerQuotations']);
      expect(JSON.stringify(refused.body)).toContain(quotation.body.reference);
    });

    it('is refused for unpaid supplier expenses and open transport jobs', async () => {
      const supplier = await newPartner('Unpaid Supplier Ltd', [
        'supplier',
        'transporter',
      ]);
      const shipment = await ops()
        .post('/shipments', {
          customerId,
          mode: 'road',
          direction: 'import',
          origin: 'Mombasa',
          destination: 'Nairobi ICD',
          cargoDescription: 'Transport test',
          eta: when(3),
        })
        .expect(201);
      const shipmentId = (await db.orm.public.Shipment.where({
        reference: shipment.body.reference,
      }).first())!.id;
      const chargeType =
        (await db.orm.public.ChargeType.first({
          code: 'TRANSPORT',
        })) ?? (await db.orm.public.ChargeType.all())[0];
      await db.runtime().execute(
        db.raw.sql`
          INSERT INTO "Expense" ("supplierId", "chargeTypeId", description, amount, "incurredOn", status)
          VALUES (${supplier.id}::int, ${chargeType.id}::int, 'Port handling', 1500.00, '2026-11-30', 'pending_approval')
        `
          .affectedCount()
          .build(),
      );
      await db.runtime().execute(
        db.raw.sql`
          INSERT INTO "TransportJob" ("shipmentId", "transporterId", "pickupLocation", "deliveryLocation", status)
          VALUES (${shipmentId}::int, ${supplier.id}::int, 'Mombasa', 'Nairobi', 'planned')
        `
          .affectedCount()
          .build(),
      );
      const refused = await ops()
        .post(`/parties/${supplier.id}/archive`)
        .expect(409);
      expect(fieldsIn(refused.body)).toEqual([
        'transportJobs',
        'unpaidExpenses',
      ]);
      expect(refused.body.details[0].messages[0]).toContain(
        `${shipment.body.reference} (Mombasa to Nairobi)`,
      );
      expect(refused.body.details[1].messages[0]).toContain(
        'Port handling (KES 1500.00, 2026-11-30)',
      );

      // Once the job is delivered and the expense paid, archiving goes ahead.
      await db.runtime().execute(
        db.raw.sql`
          UPDATE "TransportJob" SET status = 'delivered', "actualDeliveryAt" = now()
          WHERE "transporterId" = ${supplier.id}::int
        `
          .affectedCount()
          .build(),
      );
      await db.runtime().execute(
        db.raw.sql`
          UPDATE "Expense" SET status = 'paid', "approvedById" = 1, "approvedAt" = now(), "paidAt" = now()
          WHERE "supplierId" = ${supplier.id}::int
        `
          .affectedCount()
          .build(),
      );
      await ops().post(`/parties/${supplier.id}/archive`).expect(200);
      // History is kept: the expense and job still point at the archived supplier.
      expect(
        await db.orm.public.Expense.where({ supplierId: supplier.id }).first(),
      ).not.toBeNull();
    });

    it('is refused for a customer with an unpaid issued invoice', async () => {
      const owing = (
        await admin()
          .post('/parties', { name: 'Owing Customer Ltd', roles: ['customer'] })
          .expect(201)
      ).body.id as number;
      const shipment = await ops()
        .post('/shipments', {
          customerId: owing,
          mode: 'road',
          direction: 'import',
          origin: 'Mombasa',
          destination: 'Nairobi ICD',
          cargoDescription: 'Invoice test',
          eta: when(3),
        })
        .expect(201);
      const ship = (await db.orm.public.Shipment.where({
        reference: shipment.body.reference,
      }).first())!;
      // Delivered, so only the invoice is outstanding.
      await db.runtime().execute(
        db.raw.sql`
          UPDATE "Shipment" SET status = 'delivered', atd = now() - interval '2 days',
            ata = now() - interval '1 day', "deliveredAt" = now()
          WHERE id = ${ship.id}::int
        `
          .affectedCount()
          .build(),
      );
      await db.runtime().execute(
        db.raw.sql`
          INSERT INTO "Invoice" (number, "shipmentId", "customerId", status, "issueDate", "dueDate",
            "customerName", subtotal, "taxTotal", total, "issuedAt")
          VALUES ('INV-TEST-0001', ${ship.id}::int, ${owing}::int, 'issued', '2026-11-01', '2026-11-15',
            'Owing Customer Ltd', 1000.00, 160.00, 1160.00, now())
        `
          .affectedCount()
          .build(),
      );
      const refused = await admin()
        .post(`/parties/${owing}/archive`)
        .expect(409);
      expect(refused.body.details).toEqual([
        {
          field: 'unpaidInvoices',
          messages: ['1 unpaid invoice: INV-TEST-0001.'],
        },
      ]);
    });

    it('stops an archived partner being chosen, and only an administrator restores it', async () => {
      const agent = await newPartner('Archived Agent Ltd', ['agent']);
      await ops().post(`/parties/${agent.id}/archive`).expect(200);
      const refused = await admin()
        .post('/bookings', {
          customerId,
          agentId: agent.id,
          mode: 'sea',
          direction: 'import',
          origin: 'Shanghai',
          destination: 'Mombasa',
          cargoSummary: 'Refused',
        })
        .expect(409);
      expect(refused.body.message).toContain('archived');
      await ops().patch(`/parties/${agent.id}`, { city: 'X' }).expect(409);
      await ops().post(`/parties/${agent.id}/deactivate`).expect(409);

      const opsRestore = await ops()
        .post(`/parties/${agent.id}/restore`)
        .expect(403);
      expect(opsRestore.body.message).toContain('administrator');
      await management().post(`/parties/${agent.id}/restore`).expect(403);
      await admin().post(`/parties/${agent.id}/restore`).expect(200);
      expect(await audits(agent.id)).toEqual(['create', 'archive', 'restore']);
    });

    it('never deletes: the record and its links remain after archiving', async () => {
      const carrier = await newPartner('Kept Carrier Ltd', ['carrier']);
      const done = await booking({ carrierId: carrier.id });
      await admin()
        .post(`/bookings/${done.reference}/cancel`, { reason: 'Kept' })
        .expect(200);
      await ops().post(`/parties/${carrier.id}/archive`).expect(200);
      const view = await ops().get(`/bookings/${done.reference}`).expect(200);
      expect(view.body.carrier.id).toBe(carrier.id);
      await ops().get(`/parties/${carrier.id}`).expect(200);
      await ops().delete(`/parties/${carrier.id}`).expect(404);
    });
  });
});
