import { INestApplication } from '@nestjs/common';
import type { Server } from 'node:http';
import request from 'supertest';
import { db } from '../src/prisma/db.js';
import { addDays } from '../src/finance/finance-rules.js';
import { nairobiToday } from '../src/quotations/quotation-rules.js';
import { seedDemo } from '../src/seed/demo.js';
import { seedSetup } from '../src/seed/setup.js';
import {
  ADMIN,
  createTestApp,
  DEMO_PASSWORD,
  resetDatabase,
} from './support/app.js';

// Phase 4B (repository owner, 2026-12-03): invoices, credit notes, payments and allocations,
// disputes. Fictional data only.

const OPERATIONS = 'a.wanjiru@freight-demo.example';
const SALES = 'b.otieno@freight-demo.example';
const FINANCE = 'f.mwende@freight-demo.example';
const MANAGEMENT = 'g.nduta@freight-demo.example';

const DAY = 24 * 60 * 60 * 1000;
const when = (days: number) => new Date(Date.now() + days * DAY).toISOString();

interface InvoiceView {
  id: number;
  number: string | null;
  status: string;
  state: string;
  shipment: { reference: string };
  customer: { id: number };
  issueDate: string | null;
  dueDate: string | null;
  subtotal: string;
  tax: string;
  total: string;
  credited: string;
  paid: string;
  balance: string;
  openDisputes: number;
  customerName: string | null;
  supplementary: boolean;
  booking: {
    reference: string;
    quotation: { reference: string } | null;
  } | null;
  lines: {
    id: number;
    description: string;
    isDisbursement: boolean;
    amounts: { net: string; tax: string; total: string };
  }[];
  creditNotes: { number: string; total: string }[];
  allocations?: { id: number; amount: string; counts: boolean }[];
  creditChecks?: { decision: string; reason: string }[];
  disputes: { id: number; status: string }[];
}

interface PaymentView {
  id: number;
  reference: string;
  status: string;
  amount: string;
  allocated: string;
  unallocated: string;
  allocations: { id: number; amount: string; invoice: { number: string } }[];
}

describe('Finance: invoices, payments and disputes (e2e)', () => {
  let app: INestApplication<Server>;
  const tokens: Record<string, string> = {};
  let customerId: number;
  let carrierId: number;
  let agentId: number;
  let chargeTypes: Record<string, number>;
  const today = nairobiToday();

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
  const fin = () => api(tokens.finance);
  const ops = () => api(tokens.operations);

  const idOf = async (name: string) =>
    (await db.orm.public.Party.where({ name }).first())!.id;

  const newCustomer = async (name: string, extra: object = {}) =>
    (
      await admin()
        .post('/parties', { name, roles: ['customer'], ...extra })
        .expect(201)
    ).body as { id: number };

  const newShipment = async (forCustomer = customerId, extra: object = {}) =>
    (
      await ops()
        .post('/shipments', {
          customerId: forCustomer,
          mode: 'road',
          direction: 'import',
          origin: 'Mombasa',
          destination: 'Nairobi ICD',
          cargoDescription: 'Clearing only: 1 × 20ft, electrical goods',
          eta: when(3),
          ...extra,
        })
        .expect(201)
    ).body as { reference: string };

  const line = (unitPrice: string, extra: object = {}) => ({
    description: 'Clearing fee',
    quantity: '1',
    unitPrice,
    taxRate: '16',
    ...extra,
  });

  /** An issued invoice with one 16% VAT line: net `net`, so the total is net × 1.16. */
  const issuedInvoice = async (
    net: string,
    forCustomer = customerId,
  ): Promise<InvoiceView> => {
    const shipment = await newShipment(forCustomer);
    const draft = (
      await fin()
        .post('/invoices', { shipmentReference: shipment.reference })
        .expect(201)
    ).body as InvoiceView;
    await fin()
      .patch(`/invoices/${draft.id}`, { lines: [line(net)] })
      .expect(200);
    return (await fin().post(`/invoices/${draft.id}/issue`).expect(200))
      .body as InvoiceView;
  };

  const transfer = (
    forCustomer: number,
    amount: string,
    extra: object = {},
  ) => ({
    customerId: forCustomer,
    method: 'bank_transfer',
    amount,
    receivedAt: when(-1),
    externalReference: `FT${Math.random().toString().slice(2, 12)}`,
    ...extra,
  });

  const invoice = async (id: number, token = tokens.finance) =>
    (await api(token).get(`/invoices/${id}`).expect(200)).body as InvoiceView;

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
    tokens.sales = await signIn(SALES, DEMO_PASSWORD);
    tokens.finance = await signIn(FINANCE, DEMO_PASSWORD);
    tokens.operations = await signIn(OPERATIONS, DEMO_PASSWORD);
    tokens.management = await signIn(MANAGEMENT, DEMO_PASSWORD);
    customerId = (
      await newCustomer('Finance Test Traders Ltd', {
        legalName: 'Finance Test Traders Limited',
        kraPin: 'P051234567Z',
        paymentTermsDays: 30,
      })
    ).id;
    carrierId = await idOf('Indigo Ocean Lines');
    agentId = await idOf('Eastgate Forwarding (Shanghai)');
    const types = await db.orm.public.ChargeType.all();
    chargeTypes = Object.fromEntries(types.map((t) => [t.code, t.id]));
  });

  afterAll(async () => {
    await app.close();
  });

  describe('access', () => {
    it('lets finance, operations, management and admin read invoices, and only finance and admin write', async () => {
      await api().get('/invoices').expect(401);
      for (const role of ['finance', 'operations', 'management', 'admin']) {
        await api(tokens[role]).get('/invoices').expect(200);
      }
      await api(tokens.sales).get('/invoices').expect(403);
      const shipment = await newShipment();
      for (const role of ['operations', 'management', 'sales']) {
        await api(tokens[role])
          .post('/invoices', { shipmentReference: shipment.reference })
          .expect(403);
      }
    });

    it('keeps payments to finance, management and admin, and recording to finance and admin', async () => {
      for (const role of ['finance', 'management', 'admin']) {
        await api(tokens[role]).get('/payments').expect(200);
      }
      for (const role of ['operations', 'sales']) {
        await api(tokens[role]).get('/payments').expect(403);
      }
      await api(tokens.management)
        .post('/payments', transfer(customerId, '10'))
        .expect(403);
    });
  });

  describe('drafts', () => {
    it('prefills the first invoice from the accepted quotation, and starts a supplementary one empty', async () => {
      const quotation = (
        await admin()
          .post('/quotations', {
            customerId,
            mode: 'sea',
            direction: 'import',
            origin: 'Shanghai',
            destination: 'Mombasa',
            cargoSummary: '1 × 40ft HC, machine parts',
            issueDate: today,
            validUntil: addDays(today, 30),
            lines: [
              {
                chargeTypeId: chargeTypes.CLEARING_FEE,
                description: 'Clearing fee',
                quantity: '1',
                unitPrice: '25000',
                taxRate: '16',
              },
              {
                chargeTypeId: chargeTypes.IMPORT_DUTY,
                description: 'Import duty (at cost)',
                quantity: '1',
                unitPrice: '80000',
                taxCategory: 'outside_vat',
                taxRate: '0',
              },
            ],
          })
          .expect(201)
      ).body as { reference: string };
      await admin()
        .post(`/quotations/${quotation.reference}/status`, {
          status: 'sent',
          sentAt: new Date().toISOString(),
          sentTo: 'buyer@finance-test.example',
        })
        .expect(200);
      await admin()
        .post(`/quotations/${quotation.reference}/status`, {
          status: 'accepted',
          decidedAt: new Date().toISOString(),
        })
        .expect(200);
      const booking = (
        await admin()
          .post(`/quotations/${quotation.reference}/convert`, {
            plannedEtd: when(2),
            plannedEta: when(20),
          })
          .expect(201)
      ).body as { reference: string };
      await admin().post(`/bookings/${booking.reference}/confirm`).expect(200);
      const shipment = (
        await ops()
          .post('/shipments', { bookingReference: booking.reference })
          .expect(201)
      ).body as { reference: string };

      const first = (
        await fin()
          .post('/invoices', { shipmentReference: shipment.reference })
          .expect(201)
      ).body as InvoiceView;
      expect(first).toMatchObject({
        number: null,
        status: 'draft',
        state: 'draft',
        supplementary: false,
        subtotal: '105000.00',
        tax: '4000.00',
        total: '109000.00',
        balance: '0.00',
        booking: {
          reference: booking.reference,
          quotation: { reference: quotation.reference },
        },
      });
      expect(first.lines.map((l) => [l.description, l.isDisbursement])).toEqual(
        [
          ['Clearing fee', false],
          ['Import duty (at cost)', true],
        ],
      );

      const second = (
        await fin()
          .post('/invoices', { shipmentReference: shipment.reference })
          .expect(201)
      ).body as InvoiceView;
      expect(second.supplementary).toBe(true);
      expect(second.lines).toEqual([]);
    });

    it('edits a draft, refuses to issue it empty, and cancels it with a reason', async () => {
      const shipment = await newShipment();
      const draft = (
        await fin()
          .post('/invoices', { shipmentReference: shipment.reference })
          .expect(201)
      ).body as InvoiceView;
      const empty = await fin().post(`/invoices/${draft.id}/issue`).expect(400);
      expect(empty.body.details[0].field).toBe('lines');
      await fin()
        .post('/invoices', { shipmentReference: 'FMS-NOPE-0000' })
        .expect(400);

      const edited = (
        await fin()
          .patch(`/invoices/${draft.id}`, {
            lines: [line('1000.50'), line('99.99', { quantity: '2.5' })],
            notes: 'Fictional test invoice',
          })
          .expect(200)
      ).body as InvoiceView;
      // 1000.50 + round(2.5 × 99.99) = 1000.50 + 249.98; VAT 160.08 + 40.00.
      expect(edited).toMatchObject({
        subtotal: '1250.48',
        tax: '200.08',
        total: '1450.56',
      });

      await fin().post(`/invoices/${draft.id}/cancel`, {}).expect(400);
      const cancelled = (
        await fin()
          .post(`/invoices/${draft.id}/cancel`, { reason: 'Raised in error' })
          .expect(200)
      ).body as InvoiceView;
      expect(cancelled.state).toBe('cancelled');
      await fin().patch(`/invoices/${draft.id}`, { lines: [] }).expect(409);
      await fin().post(`/invoices/${draft.id}/issue`).expect(409);
    });
  });

  describe('issuing', () => {
    it('numbers the invoice, freezes the customer details and totals, and locks it', async () => {
      const issued = await issuedInvoice('1000');
      expect(issued.number).toMatch(/^INV-\d{4}-\d{4}$/);
      expect(issued).toMatchObject({
        status: 'issued',
        state: 'unpaid',
        issueDate: today,
        dueDate: addDays(today, 30),
        customerName: 'Finance Test Traders Limited',
        total: '1160.00',
        balance: '1160.00',
      });
      await fin()
        .patch(`/invoices/${issued.id}`, { lines: [line('1')] })
        .expect(409);
      const refused = await fin()
        .post(`/invoices/${issued.id}/cancel`, { reason: 'Mistake' })
        .expect(409);
      expect(refused.body.message).toMatch(/credit note/);
      // A later change to the customer does not change the issued invoice.
      await admin()
        .patch(`/parties/${customerId}`, { legalName: 'Renamed Limited' })
        .expect(200);
      expect((await invoice(issued.id)).customerName).toBe(
        'Finance Test Traders Limited',
      );
      await admin()
        .patch(`/parties/${customerId}`, {
          legalName: 'Finance Test Traders Limited',
        })
        .expect(200);
    });

    it('refuses a future issue date and a due date before the issue date', async () => {
      const shipment = await newShipment();
      const draft = (
        await fin()
          .post('/invoices', { shipmentReference: shipment.reference })
          .expect(201)
      ).body as InvoiceView;
      await fin()
        .patch(`/invoices/${draft.id}`, { lines: [line('10')] })
        .expect(200);
      const refused = await fin()
        .post(`/invoices/${draft.id}/issue`, {
          issueDate: addDays(today, 1),
          dueDate: today,
        })
        .expect(400);
      expect(
        refused.body.details.map((d: { field: string }) => d.field),
      ).toEqual(['issueDate', 'dueDate']);
    });

    it('warns over the credit limit; a stop is recorded and the invoice stays a draft; proceeding issues it', async () => {
      const limited = (
        await newCustomer('Credit Limited Traders Ltd', {
          creditLimit: '1000.00',
        })
      ).id;
      const shipment = await newShipment(limited);
      const draft = (
        await fin()
          .post('/invoices', { shipmentReference: shipment.reference })
          .expect(201)
      ).body as InvoiceView;
      await fin()
        .patch(`/invoices/${draft.id}`, { lines: [line('1000')] })
        .expect(200);

      const warning = await fin()
        .post(`/invoices/${draft.id}/issue`)
        .expect(409);
      expect(warning.body.message).toMatch(/Issuing this invoice/);
      expect(warning.body.details[0]).toMatchObject({
        field: 'creditDecision',
        exposure: '0.00',
        creditLimit: '1000.00',
        attemptedAmount: '1160.00',
        canOverride: true,
      });
      await fin()
        .post(`/invoices/${draft.id}/issue`, {
          creditDecision: { decision: 'request_approval', reason: 'x' },
        })
        .expect(400);

      await fin()
        .post(`/invoices/${draft.id}/issue`, {
          creditDecision: { decision: 'blocked', reason: 'Collect first' },
        })
        .expect(409);
      expect((await invoice(draft.id)).state).toBe('draft');

      const issued = (
        await fin()
          .post(`/invoices/${draft.id}/issue`, {
            creditDecision: {
              decision: 'proceed',
              reason: 'Long-standing customer',
            },
          })
          .expect(200)
      ).body as InvoiceView;
      expect(issued.state).toBe('unpaid');
      expect(issued.creditChecks?.map((c) => c.decision)).toEqual([
        'blocked',
        'proceed',
      ]);
      // Operations views invoices but not credit decisions or payment details.
      const seenByOps = await invoice(draft.id, tokens.operations);
      expect(seenByOps.creditChecks).toBeUndefined();
      expect(seenByOps.allocations).toBeUndefined();
    });

    it('refuses to invoice an archived customer', async () => {
      const gone = (await newCustomer('Archived Invoice Customer Ltd')).id;
      const shipment = await newShipment(gone);
      await db
        .runtime()
        .execute(
          db.raw
            .sql`UPDATE "Party" SET "archivedAt" = now() WHERE id = ${gone}::int`
            .affectedCount()
            .build(),
        );
      const refused = await fin()
        .post('/invoices', { shipmentReference: shipment.reference })
        .expect(409);
      expect(refused.body.message).toMatch(/archived/);
    });
  });

  describe('payments and allocations', () => {
    it('records a bank transfer, splits it across invoices, and keeps the rest as credit', async () => {
      const a = await issuedInvoice('1000'); // 1160.00
      const b = await issuedInvoice('500'); // 580.00
      const payment = (
        await fin()
          .post(
            '/payments',
            transfer(customerId, '1500', {
              allocations: [{ invoiceId: a.id, amount: '1160' }],
            }),
          )
          .expect(201)
      ).body as PaymentView;
      expect(payment.reference).toMatch(/^RCT-\d{4}-\d{4}$/);
      expect(payment).toMatchObject({
        status: 'cleared',
        amount: '1500.00',
        allocated: '1160.00',
        unallocated: '340.00',
      });
      expect((await invoice(a.id)).state).toBe('paid');

      const tooMuch = await fin()
        .post(`/payments/${payment.id}/allocations`, {
          allocations: [{ invoiceId: b.id, amount: '340.01' }],
        })
        .expect(400);
      expect(tooMuch.body.details[0].field).toBe('allocations');
      await fin()
        .post(`/payments/${payment.id}/allocations`, {
          allocations: [{ invoiceId: b.id, amount: '340' }],
        })
        .expect(200);
      expect(await invoice(b.id)).toMatchObject({
        state: 'part_paid',
        paid: '340.00',
        balance: '240.00',
      });
    });

    it('refuses invoices of other customers, a missing bank reference and a duplicate transfer', async () => {
      const other = (await newCustomer('Other Payer Ltd')).id;
      const theirs = await issuedInvoice('100', other);
      const refused = await fin()
        .post(
          '/payments',
          transfer(customerId, '50', {
            allocations: [{ invoiceId: theirs.id, amount: '50' }],
          }),
        )
        .expect(400);
      expect(refused.body.details[0].messages[0]).toMatch(/another customer/);
      await fin()
        .post(
          '/payments',
          transfer(customerId, '50', { externalReference: null }),
        )
        .expect(400);
      const once = transfer(customerId, '50');
      await fin().post('/payments', once).expect(201);
      const twice = await fin().post('/payments', once).expect(409);
      expect(twice.body.message).toMatch(/already recorded as RCT-/);
      await fin()
        .post('/payments', transfer(customerId, '50', { receivedAt: when(1) }))
        .expect(400);
    });

    it('clears or bounces cheques; a bounce makes the invoice owed again', async () => {
      const owed = await issuedInvoice('200'); // 232.00
      const cheque = {
        customerId,
        method: 'cheque',
        amount: '232.00',
        receivedAt: when(-2),
        chequeNumber: '000123',
        chequeBank: 'Fictional Bank Ltd',
        chequeDate: today,
        allocations: [{ invoiceId: owed.id, amount: '232' }],
      };
      await fin()
        .post('/payments', { ...cheque, chequeNumber: null, allocations: [] })
        .expect(400);
      const payment = (await fin().post('/payments', cheque).expect(201))
        .body as PaymentView;
      expect(payment.status).toBe('received');
      expect((await invoice(owed.id)).state).toBe('paid');
      await fin().post(`/payments/${payment.id}/reconcile`).expect(409);

      await fin().post(`/payments/${payment.id}/bounce`, {}).expect(400);
      const bounced = (
        await fin()
          .post(`/payments/${payment.id}/bounce`, {
            reason: 'Refer to drawer',
          })
          .expect(200)
      ).body as PaymentView;
      expect(bounced).toMatchObject({ status: 'bounced', unallocated: '0.00' });
      const after = await invoice(owed.id);
      expect(after).toMatchObject({ state: 'unpaid', balance: '232.00' });
      expect(after.allocations?.[0].counts).toBe(false);
      await fin().post(`/payments/${payment.id}/clear`).expect(409);
      await fin()
        .post(`/payments/${payment.id}/allocations`, {
          allocations: [{ invoiceId: owed.id, amount: '1' }],
        })
        .expect(409);

      // A replacement cheque clears and is reconciled; then it cannot be cancelled.
      const replacement = (
        await fin()
          .post('/payments', { ...cheque, chequeNumber: '000124' })
          .expect(201)
      ).body as PaymentView;
      await fin()
        .post(`/payments/${replacement.id}/clear`, { clearedAt: when(1) })
        .expect(400);
      await fin().post(`/payments/${replacement.id}/clear`).expect(200);
      await fin().post(`/payments/${replacement.id}/reconcile`).expect(200);
      const locked = await fin()
        .post(`/payments/${replacement.id}/cancel`, { reason: 'Mistake' })
        .expect(409);
      expect(locked.body.message).toMatch(/reconciled/);
      expect((await invoice(owed.id)).state).toBe('paid');
    });

    it('takes an allocation back, which leaves the money as customer credit', async () => {
      const paid = await issuedInvoice('100'); // 116.00
      const payment = (
        await fin()
          .post(
            '/payments',
            transfer(customerId, '116', {
              allocations: [{ invoiceId: paid.id, amount: '116' }],
            }),
          )
          .expect(201)
      ).body as PaymentView;
      const allocationId = payment.allocations[0].id;
      await fin()
        .post(`/payments/${payment.id}/allocations/${allocationId}/remove`, {})
        .expect(400);
      const after = (
        await fin()
          .post(`/payments/${payment.id}/allocations/${allocationId}/remove`, {
            reason: 'Allocated to the wrong invoice',
          })
          .expect(200)
      ).body as PaymentView;
      expect(after).toMatchObject({ allocated: '0.00', unallocated: '116.00' });
      expect((await invoice(paid.id)).state).toBe('unpaid');
      const history = await db.orm.public.AuditLog.where({
        entityType: 'Payment',
        entityId: payment.id,
        action: 'unallocate',
      }).first();
      expect(history?.summary).toMatch(/Allocated to the wrong invoice/);
    });

    it('never allocates more than an invoice balance when two payments race', async () => {
      const target = await issuedInvoice('1000'); // 1160.00
      const [p1, p2] = await Promise.all([
        fin().post('/payments', transfer(customerId, '1000')).expect(201),
        fin().post('/payments', transfer(customerId, '1000')).expect(201),
      ]);
      const results = await Promise.all(
        [p1, p2].map((p) =>
          fin().post(`/payments/${p.body.id}/allocations`, {
            allocations: [{ invoiceId: target.id, amount: '1000' }],
          }),
        ),
      );
      expect(results.map((r) => r.status).sort((a, b) => a - b)).toEqual([
        200, 400,
      ]);
      expect((await invoice(target.id)).balance).toBe('160.00');
    });
  });

  describe('credit notes', () => {
    it('credits at most the balance, numbers the note and reduces the balance', async () => {
      const target = await issuedInvoice('1000'); // 1160.00
      const over = await fin()
        .post(`/invoices/${target.id}/credit-notes`, {
          reason: 'Overcharge',
          lines: [line('1000.01')],
        })
        .expect(400);
      expect(over.body.details[0].messages[0]).toMatch(/still owed/);
      const credited = (
        await fin()
          .post(`/invoices/${target.id}/credit-notes`, {
            reason: 'Storage charged twice',
            lines: [
              {
                ...line('250'),
                invoiceLineId: target.lines[0].id,
              },
            ],
          })
          .expect(201)
      ).body as InvoiceView;
      expect(credited.creditNotes[0].number).toMatch(/^CN-\d{4}-\d{4}$/);
      expect(credited).toMatchObject({
        credited: '290.00',
        balance: '870.00',
        state: 'part_paid',
      });
      await fin()
        .post(`/invoices/${target.id}/credit-notes`, {
          reason: 'Wrong line',
          lines: [{ ...line('1'), invoiceLineId: 999999 }],
        })
        .expect(400);
    });

    it('refuses a credit note on a draft or on a paid invoice', async () => {
      const shipment = await newShipment();
      const draft = (
        await fin()
          .post('/invoices', { shipmentReference: shipment.reference })
          .expect(201)
      ).body as InvoiceView;
      await fin()
        .post(`/invoices/${draft.id}/credit-notes`, {
          reason: 'x',
          lines: [line('1')],
        })
        .expect(409);
      const paid = await issuedInvoice('10'); // 11.60
      await fin()
        .post(
          '/payments',
          transfer(customerId, '11.60', {
            allocations: [{ invoiceId: paid.id, amount: '11.60' }],
          }),
        )
        .expect(201);
      const refused = await fin()
        .post(`/invoices/${paid.id}/credit-notes`, {
          reason: 'Goodwill',
          lines: [line('1')],
        })
        .expect(400);
      expect(refused.body.details[0].messages[0]).toMatch(
        /remove its payment allocation first/,
      );
    });
  });

  describe('disputes', () => {
    it('lets finance open invoice disputes and operations open shipment disputes, and blocks archiving until resolved', async () => {
      const disputing = (await newCustomer('Disputing Customer Ltd')).id;
      const target = await issuedInvoice('100', disputing);

      await ops()
        .post('/disputes', { invoiceId: target.id, reason: 'Wrong rate' })
        .expect(403);
      await fin()
        .post('/disputes', {
          invoiceId: target.id,
          shipmentReference: target.shipment.reference,
          reason: 'Both',
        })
        .expect(400);
      const billing = (
        await fin()
          .post('/disputes', {
            invoiceId: target.id,
            reason: 'Customer says the clearing fee was agreed lower',
          })
          .expect(201)
      ).body as { id: number; status: string; category: string };
      expect(billing).toMatchObject({ status: 'open', category: 'billing' });
      expect((await invoice(target.id)).openDisputes).toBe(1);

      // Settle the invoice, so only the dispute blocks archiving.
      await fin()
        .post(
          '/payments',
          transfer(disputing, '116', {
            allocations: [{ invoiceId: target.id, amount: '116' }],
          }),
        )
        .expect(201);
      await db.runtime().execute(
        db.raw.sql`
          UPDATE "Shipment" SET status = 'delivered', atd = now() - interval '2 days',
            ata = now() - interval '1 day', "deliveredAt" = now()
          WHERE reference = ${target.shipment.reference}::text
        `
          .affectedCount()
          .build(),
      );
      const refused = await admin()
        .post(`/parties/${disputing}/archive`)
        .expect(409);
      expect(refused.body.details).toEqual([
        {
          field: 'openDisputes',
          messages: [`1 open dispute: ${target.number} (billing).`],
        },
      ]);

      await ops()
        .post(`/disputes/${billing.id}/resolve`, { resolution: 'x' })
        .expect(403);
      await api(tokens.management)
        .post(`/disputes/${billing.id}/resolve`, {})
        .expect(400);
      const resolved = (
        await api(tokens.management)
          .post(`/disputes/${billing.id}/resolve`, {
            resolution: 'Rate confirmed from the signed quotation',
          })
          .expect(200)
      ).body as { status: string; resolvedBy: { name: string } };
      expect(resolved.status).toBe('resolved');
      await fin()
        .post(`/disputes/${billing.id}/resolve`, { resolution: 'again' })
        .expect(409);
      await admin().post(`/parties/${disputing}/archive`).expect(200);
      // An archived party cannot have a new dispute opened with them.
      const late = await fin()
        .post('/disputes', { invoiceId: target.id, reason: 'Late claim' })
        .expect(409);
      expect(late.body.message).toMatch(/archived/);
    });

    it('opens a shipment dispute with its carrier, never with an unrelated party', async () => {
      const shipment = await newShipment(customerId, { carrierId, agentId });
      await ops()
        .post('/disputes', {
          shipmentReference: shipment.reference,
          reason: 'Cartons crushed',
        })
        .expect(400);
      const unrelated = (await newCustomer('Unrelated Party Ltd')).id;
      await ops()
        .post('/disputes', {
          shipmentReference: shipment.reference,
          partyId: unrelated,
          category: 'cargo_claim',
          reason: 'Cartons crushed',
        })
        .expect(400);
      await fin()
        .post('/disputes', {
          shipmentReference: shipment.reference,
          category: 'cargo_claim',
          reason: 'Cartons crushed',
        })
        .expect(403);
      const claim = (
        await ops()
          .post('/disputes', {
            shipmentReference: shipment.reference,
            partyId: carrierId,
            category: 'cargo_claim',
            reason: '3 cartons crushed on discharge',
          })
          .expect(201)
      ).body as { id: number; party: { id: number }; subject: object };
      expect(claim.party.id).toBe(carrierId);
      expect(claim.subject).toEqual({
        type: 'shipment',
        reference: shipment.reference,
      });

      const refused = await ops()
        .post(`/parties/${carrierId}/archive`)
        .expect(409);
      expect(
        refused.body.details.find(
          (d: { field: string }) => d.field === 'openDisputes',
        ).messages[0],
      ).toContain(`${shipment.reference} (cargo claim)`);

      // Sales sees shipment disputes (they view shipments) but not invoice disputes.
      const seenBySales = (
        await api(tokens.sales).get('/disputes?status=open').expect(200)
      ).body as { items: { subject: { type: string } }[] };
      expect(seenBySales.items.length).toBeGreaterThan(0);
      expect(
        seenBySales.items.every((d) => d.subject.type === 'shipment'),
      ).toBe(true);
      const byShipment = (
        await ops().get(`/disputes?shipment=${shipment.reference}`).expect(200)
      ).body as { total: number };
      expect(byShipment.total).toBe(1);
      const history = await db.orm.public.AuditLog.where({
        entityType: 'Shipment',
        action: 'dispute_open',
      }).all();
      expect(history.length).toBeGreaterThan(0);
    });
  });

  describe('lists', () => {
    it('filters invoices by state, customer and shipment', async () => {
      const lister = (await newCustomer('Invoice List Ltd')).id;
      const overdue = await issuedInvoice('10', lister);
      await db.runtime().execute(
        db.raw.sql`
          UPDATE "Invoice" SET "issueDate" = '2020-01-01', "dueDate" = '2020-01-31'
          WHERE id = ${overdue.id}::int
        `
          .affectedCount()
          .build(),
      );
      await issuedInvoice('20', lister);
      const outstanding = (
        await fin()
          .get(`/invoices?customerId=${lister}&state=outstanding`)
          .expect(200)
      ).body as { total: number };
      expect(outstanding.total).toBe(2);
      const late = (
        await fin()
          .get(`/invoices?customerId=${lister}&state=overdue`)
          .expect(200)
      ).body as { items: InvoiceView[] };
      expect(late.items.map((i) => i.id)).toEqual([overdue.id]);
      const byShipment = (
        await fin()
          .get(`/invoices?shipment=${overdue.shipment.reference}`)
          .expect(200)
      ).body as { total: number };
      expect(byShipment.total).toBe(1);
      await fin().get('/invoices?state=nonsense').expect(400);
    });
  });
});
