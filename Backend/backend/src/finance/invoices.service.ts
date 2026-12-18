import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { Numeric } from '@prisma/orm-postgres/target/codec-types';
import { randomUUID } from 'node:crypto';
import { AuditService } from '../audit/audit.service.js';
import type { Principal } from '../auth/auth.decorators.js';
import { normalizeDecimal } from '../common/decimal-fields.js';
import type { Page } from '../common/pagination.dto.js';
import {
  validationFailed,
  type FieldProblem,
} from '../common/validation-exception.js';
import { CreditService, type CreditFigures } from '../credit/credit.service.js';
import { BILLING_VIEW } from '../parties/parties.service.js';
import { containsPattern } from '../parties/party-rules.js';
import { PrismaService, type Tx } from '../prisma/prisma.service.js';
import {
  isCalendarDate,
  lineProblems,
  MAX_TOTAL,
  nairobiToday,
} from '../quotations/quotation-rules.js';
import type { TaxCategory } from '../quotations/quotations.dto.js';
import { ReferencesService } from '../references/references.service.js';
import { DisputesService } from './disputes.service.js';
import { PAYMENTS_VIEW } from './finance-permissions.js';
import {
  cents,
  creditNoteProblem,
  dueDateFor,
  invoiceState,
  issueDateProblems,
  paymentCounts,
} from './finance-rules.js';
import type {
  CreateCreditNoteDto,
  CreateInvoiceDto,
  CreditNoteLineDto,
  InvoiceLineDto,
  IssueInvoiceDto,
  ListInvoicesQueryDto,
  ReasonDto,
  UpdateInvoiceDto,
} from './invoices.dto.js';

type Quantity = Numeric<12, 3>;
type Money = Numeric<14, 2>;
type Percent = Numeric<5, 2>;

const quantity = (value: string) => normalizeDecimal(value, 3) as Quantity;
const asMoney = (value: string) => normalizeDecimal(value, 2) as Money;
const percent = (value: string) => normalizeDecimal(value, 2) as Percent;
const idList = (ids: readonly number[]) => ids.join(',');

/** Totals and what has been paid or credited, all as exact decimal strings. */
export interface InvoiceFigures {
  subtotal: string;
  tax: string;
  total: string;
  credited: string;
  paid: string;
  /** What is still owed on an issued invoice; 0.00 for drafts and cancelled invoices. */
  balance: string;
}

interface ResolvedLine {
  chargeTypeId: number | null;
  description: string;
  quantity: Quantity;
  unitPrice: Money;
  taxCategory: TaxCategory;
  taxRate: Percent;
  sortOrder: number;
}

/** Thrown after the transaction commits, so a "stop" decision stays recorded. */
function blockedError(figures: CreditFigures) {
  return new ConflictException({
    message:
      'The invoice was not issued: the decision to stop at the credit limit has been recorded. It stays a draft.',
    details: [
      {
        field: 'creditDecision',
        messages: ['Stopped at the credit limit.'],
        decision: 'blocked',
        ...figures,
      },
    ],
  });
}

/**
 * Invoices and credit notes (Phase 4B, repository owner, 2026-12-03). One shipment may have
 * several invoices (the first plus supplementary ones). A draft is edited freely and gets its
 * number when issued; an issued invoice is locked (KRA eTIMS) and corrected with credit notes.
 * Totals are frozen at issue; balances and states are derived.
 */
@Injectable()
export class InvoicesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly references: ReferencesService,
    private readonly credit: CreditService,
    private readonly disputes: DisputesService,
  ) {}

  async list(query: ListInvoicesQueryDto) {
    const { client } = this.prisma;
    const today = nairobiToday();
    // Raw parameters cannot be null: an empty string or 0 means "no filter".
    const state = query.state ?? '';
    const customerId = query.customerId ?? 0;
    const shipment = query.shipment ?? '';
    const pattern = query.q ? containsPattern(query.q) : '';
    const plan = client.raw.sql`
      WITH figures AS (
        SELECT i.id, i."customerId", i."issuedAt", i."createdAt", i.number, i.status,
          s.reference AS shipment, c.name AS customer,
          CASE
            WHEN i.status <> 'issued' THEN i.status
            WHEN b.balance <= 0 THEN 'paid'
            WHEN i."dueDate" < ${today}::date THEN 'overdue'
            WHEN b.balance < i.total THEN 'part_paid'
            ELSE 'unpaid'
          END AS state
        FROM "Invoice" i
        JOIN "Shipment" s ON s.id = i."shipmentId"
        JOIN "Party" c ON c.id = i."customerId"
        CROSS JOIN LATERAL (
          SELECT i.total
            - (SELECT COALESCE(SUM(cn.total), 0) FROM "CreditNote" cn
                WHERE cn."invoiceId" = i.id AND cn.status = 'issued')
            - (SELECT COALESCE(SUM(pa.amount), 0) FROM "PaymentAllocation" pa
                JOIN "Payment" p ON p.id = pa."paymentId"
                WHERE pa."invoiceId" = i.id AND p.status NOT IN ('bounced', 'cancelled'))
            AS balance
        ) b
      ),
      matching AS (
        SELECT * FROM figures
        WHERE (${state}::text = ''
                OR state = ${state}::text
                OR (${state}::text = 'outstanding' AND state IN ('unpaid', 'part_paid', 'overdue')))
          AND (${customerId}::int = 0 OR "customerId" = ${customerId}::int)
          AND (${shipment}::text = '' OR shipment = ${shipment}::text)
          AND (${pattern}::text = ''
                OR number ILIKE ${pattern}::text
                OR shipment ILIKE ${pattern}::text
                OR customer ILIKE ${pattern}::text)
      )
      SELECT
        (SELECT COUNT(*)::int FROM matching) AS "total",
        COALESCE((
          SELECT json_agg(page.id)::text FROM (
            SELECT id FROM matching
            ORDER BY COALESCE("issuedAt", "createdAt") DESC, id DESC
            LIMIT ${query.limit}::int OFFSET ${query.offset}::int
          ) page
        ), '[]') AS "ids"
    `
      .returnsRow({ total: 'pg/int4@1', ids: 'pg/text@1' })
      .build();
    const [{ total, ids: idsJson }] = await client.runtime().query(plan);
    const items = await this.summaries(JSON.parse(idsJson) as number[]);
    return { items, total } satisfies Page<unknown>;
  }

  async getOne(id: number, user: Principal) {
    const invoice = await this.prisma.client.orm.public.Invoice.first({ id });
    if (!invoice) throw new NotFoundException('Record not found.');
    return this.detail(id, user);
  }

  /**
   * A draft for a shipment. The first invoice of a shipment is prefilled from the accepted
   * quotation behind its booking (repository owner, 2026-12-03); clearing-only shipments and
   * supplementary invoices start empty.
   */
  async createDraft(dto: CreateInvoiceDto, user: Principal) {
    const id = await this.prisma.client.transaction(async (tx) => {
      const shipment = await tx.orm.public.Shipment.where({
        reference: dto.shipmentReference,
      }).first();
      if (!shipment) {
        throw validationFailed([
          {
            field: 'shipmentReference',
            messages: ['No shipment has this reference.'],
          },
        ]);
      }
      await this.requireInvoiceableCustomer(tx, shipment.customerId);

      const earlier = await tx.orm.public.Invoice.where({
        shipmentId: shipment.id,
      })
        .where((i) => i.status.neq('cancelled'))
        .all();
      const source =
        earlier.length === 0 ? await this.quotationOf(tx, shipment) : null;
      const now = new Date();
      const invoice = await tx.orm.public.Invoice.create({
        number: null,
        shipmentId: shipment.id,
        customerId: shipment.customerId,
        status: 'draft',
        issueDate: null,
        dueDate: null,
        customerName: null,
        customerKraPin: null,
        subtotal: null,
        taxTotal: null,
        total: null,
        etimsReference: null,
        etimsStatus: 'not_submitted',
        etimsSubmittedAt: null,
        notes: dto.notes ?? null,
        legalHold: false,
        legalHoldReason: null,
        issuedAt: null,
        issuedById: null,
        cancelledAt: null,
        cancellationReason: null,
        createdById: user.id,
        createdAt: now,
        updatedAt: now,
      });
      const lines = source ? await this.quotationLines(tx, source.id) : [];
      await this.insertLines(tx, invoice.id, lines);
      await this.audit.record(tx, {
        actorUserId: user.id,
        entityType: 'Invoice',
        entityId: invoice.id,
        action: 'create',
        summary: source
          ? `Draft invoice for ${shipment.reference} created from ${source.reference}`
          : earlier.length > 0
            ? `Supplementary draft invoice for ${shipment.reference} created`
            : `Draft invoice for ${shipment.reference} created`,
        changes: this.json({
          after: {
            shipment: shipment.reference,
            customerId: shipment.customerId,
            prefilledFrom: source?.reference ?? null,
            supplementary: earlier.length > 0,
            lines: lines.map((line) => this.lineSnapshot(line)),
          },
        }),
      });
      return invoice.id;
    });
    return this.detail(id, user);
  }

  async updateDraft(id: number, dto: UpdateInvoiceDto, user: Principal) {
    if (dto.lines) this.assertValid(lineProblems(dto.lines));
    await this.prisma.client.transaction(async (tx) => {
      const before = await this.lock(tx, id);
      this.requireDraft(before.status);
      const was: Record<string, unknown> = {};
      const after: Record<string, unknown> = {};
      if (dto.notes !== undefined && dto.notes !== before.notes) {
        was.notes = before.notes;
        after.notes = dto.notes;
      }
      if (dto.lines) {
        const resolved = await this.resolveLines(tx, dto.lines);
        const existing = await tx.orm.public.InvoiceLine.where({
          invoiceId: id,
        })
          .orderBy((l) => l.sortOrder.asc())
          .all();
        was.lines = existing.map((line) => this.lineSnapshot(line));
        after.lines = resolved.map((line) => this.lineSnapshot(line));
        // Expenses re-billed on a line would lose their link; none exist before Phase 4C.
        await tx.orm.public.InvoiceLine.where({ invoiceId: id }).deleteAll();
        await this.insertLines(tx, id, resolved);
        const figures = (await this.figures([id], tx)).get(id)!;
        if (cents(figures.total) > cents(MAX_TOTAL)) {
          this.assertValid([
            { field: 'lines', messages: ['The invoice total is too large.'] },
          ]);
        }
        after.total = figures.total;
      }
      if (Object.keys(after).length === 0) return;
      await tx.orm.public.Invoice.where({ id }).update({
        ...(dto.notes === undefined ? {} : { notes: dto.notes }),
        updatedAt: new Date(),
      });
      await this.audit.record(tx, {
        actorUserId: user.id,
        entityType: 'Invoice',
        entityId: id,
        action: 'update',
        summary: `Draft invoice ${id} updated`,
        changes: this.json({ before: was, after }),
      });
    });
    return this.detail(id, user);
  }

  /**
   * Issues a draft: gives it its number, freezes the customer's name, KRA PIN and the totals, and
   * locks it. Checks the credit limit first (repository owner, 2026-12-03): over the limit, the
   * issuer proceeds (needs `credit.override`) or stops; both are recorded against the invoice.
   */
  async issue(id: number, dto: IssueInvoiceDto, user: Principal) {
    const today = nairobiToday();
    this.assertValid(
      (['issueDate', 'dueDate'] as const).flatMap((field) =>
        dto[field] !== undefined && !isCalendarDate(dto[field])
          ? [{ field, messages: ['Enter a valid date.'] }]
          : [],
      ),
    );
    const result = await this.prisma.client.transaction(async (tx) => {
      const invoice = await this.lock(tx, id);
      this.requireDraft(invoice.status);
      const customer = await this.requireInvoiceableCustomer(
        tx,
        invoice.customerId,
      );
      const lineCount = (
        await tx.orm.public.InvoiceLine.where({ invoiceId: id }).all()
      ).length;
      const figures = (await this.figures([id], tx)).get(id)!;
      if (lineCount === 0 || cents(figures.total) <= 0n) {
        this.assertValid([
          {
            field: 'lines',
            messages: [
              'Add at least one line, with a total above zero, before issuing.',
            ],
          },
        ]);
      }
      if (cents(figures.total) > cents(MAX_TOTAL)) {
        this.assertValid([
          { field: 'lines', messages: ['The invoice total is too large.'] },
        ]);
      }
      const issueDate = dto.issueDate ?? today;
      const dueDate =
        dto.dueDate ?? dueDateFor(issueDate, customer.paymentTermsDays);
      this.assertValid(issueDateProblems({ issueDate, dueDate }, today));

      const outcome = await this.credit.check(tx, {
        customerId: invoice.customerId,
        attemptedAmount: figures.total,
        amountField: 'lines',
        decision: dto.creditDecision,
        user,
        subject: 'invoice',
      });
      if (outcome.kind === 'blocked') {
        await this.credit.record(tx, {
          customerId: invoice.customerId,
          bookingId: null,
          invoiceId: id,
          outcome,
          user,
        });
        return { kind: 'blocked' as const, figures: outcome.figures };
      }
      if (outcome.kind === 'proceed') {
        await this.credit.record(tx, {
          customerId: invoice.customerId,
          bookingId: null,
          invoiceId: id,
          outcome,
          user,
        });
      }

      const invoices = tx.orm.public.Invoice;
      const number = await this.references.generate(tx, 'invoice', {
        isTaken: async (candidate) =>
          (await invoices.where({ number: candidate }).first()) !== null,
      });
      const now = new Date();
      const frozen = {
        number,
        status: 'issued' as const,
        issueDate,
        dueDate,
        customerName: customer.legalName ?? customer.name,
        customerKraPin: customer.kraPin,
        subtotal: asMoney(figures.subtotal),
        taxTotal: asMoney(figures.tax),
        total: asMoney(figures.total),
        issuedAt: now,
        issuedById: user.id,
      };
      await invoices.where({ id }).update({ ...frozen, updatedAt: now });
      await this.audit.record(tx, {
        actorUserId: user.id,
        entityType: 'Invoice',
        entityId: id,
        action: 'issue',
        summary: `${number} issued (KES ${figures.total}, due ${dueDate})`,
        changes: this.json({
          before: { status: 'draft' },
          after: { ...frozen, creditOverride: outcome.kind === 'proceed' },
        }),
      });
      return { kind: 'issued' as const };
    });
    if (result.kind === 'blocked') throw blockedError(result.figures);
    return this.detail(id, user);
  }

  /** Only drafts are cancelled; nothing is deleted. */
  async cancelDraft(id: number, dto: ReasonDto, user: Principal) {
    await this.prisma.client.transaction(async (tx) => {
      const invoice = await this.lock(tx, id);
      if (invoice.status === 'issued') {
        throw new ConflictException(
          'An issued invoice cannot be cancelled. Issue a credit note to correct it.',
        );
      }
      this.requireDraft(invoice.status);
      const now = new Date();
      await tx.orm.public.Invoice.where({ id }).update({
        status: 'cancelled',
        cancelledAt: now,
        cancellationReason: dto.reason,
        updatedAt: now,
      });
      await this.audit.record(tx, {
        actorUserId: user.id,
        entityType: 'Invoice',
        entityId: id,
        action: 'cancel',
        summary: `Draft invoice ${id} cancelled: ${dto.reason}`,
        changes: {
          before: { status: 'draft' },
          after: { status: 'cancelled', reason: dto.reason },
        },
      });
    });
    return this.detail(id, user);
  }

  /**
   * A credit note corrects an issued invoice and is issued at once (its own number, frozen
   * totals). It may credit at most what is still owed, so a balance never goes below zero.
   */
  async createCreditNote(
    id: number,
    dto: CreateCreditNoteDto,
    user: Principal,
  ) {
    const today = nairobiToday();
    const issueDate = dto.issueDate ?? today;
    this.assertValid([
      ...(isCalendarDate(issueDate)
        ? []
        : [{ field: 'issueDate', messages: ['Enter a valid date.'] }]),
      ...lineProblems(dto.lines),
    ]);
    await this.prisma.client.transaction(async (tx) => {
      // The same lock as payment allocations, so the balance cannot change underneath.
      const invoice = await this.lock(tx, id);
      if (invoice.status !== 'issued') {
        throw new ConflictException(
          'Only issued invoices are corrected with credit notes. Change or cancel the draft instead.',
        );
      }
      const dateProblems: FieldProblem[] = [];
      if (issueDate > today) {
        dateProblems.push({
          field: 'issueDate',
          messages: ['The issue date cannot be in the future.'],
        });
      } else if (issueDate < invoice.issueDate!) {
        dateProblems.push({
          field: 'issueDate',
          messages: [
            `Cannot be before the invoice's issue date (${invoice.issueDate}).`,
          ],
        });
      }
      this.assertValid(dateProblems);
      const lines = await this.resolveCreditLines(tx, id, dto.lines);

      const now = new Date();
      const notes = tx.orm.public.CreditNote;
      // Created as a draft so its totals are calculated in SQL, then issued below.
      const note = await notes.create({
        // A temporary unique value; replaced by the real number below, in the same transaction.
        number: `pending-${randomUUID()}`,
        invoiceId: id,
        status: 'draft',
        reason: dto.reason,
        issueDate: null,
        subtotal: null,
        taxTotal: null,
        total: null,
        etimsReference: null,
        etimsStatus: 'not_submitted',
        etimsSubmittedAt: null,
        issuedAt: null,
        issuedById: null,
        createdById: user.id,
        createdAt: now,
        updatedAt: now,
      });
      for (const line of lines) {
        await tx.orm.public.CreditNoteLine.create({
          creditNoteId: note.id,
          ...line,
        });
      }
      const totals = await this.creditNoteTotals(tx, note.id);
      const balance = (await this.figures([id], tx)).get(id)!.balance;
      const problem = creditNoteProblem(totals.total, {
        number: invoice.number,
        balance,
      });
      if (problem) this.assertValid([problem]);

      const number = await this.references.generate(tx, 'credit_note', {
        isTaken: async (candidate) =>
          (await notes.where({ number: candidate }).first()) !== null,
      });
      const issued = {
        number,
        status: 'issued' as const,
        issueDate,
        subtotal: asMoney(totals.subtotal),
        taxTotal: asMoney(totals.tax),
        total: asMoney(totals.total),
        issuedAt: now,
        issuedById: user.id,
      };
      await notes.where({ id: note.id }).update({ ...issued, updatedAt: now });
      const summary = `${number} issued against ${invoice.number} (KES ${totals.total}): ${dto.reason}`;
      const after = this.json({
        ...issued,
        invoice: invoice.number,
        reason: dto.reason,
        lines: lines.map((line) => ({
          ...this.lineSnapshot({ ...line, chargeTypeId: null }),
          invoiceLineId: line.invoiceLineId,
        })),
      });
      await this.audit.record(tx, {
        actorUserId: user.id,
        entityType: 'CreditNote',
        entityId: note.id,
        action: 'issue',
        summary,
        changes: { after },
      });
      await this.audit.record(tx, {
        actorUserId: user.id,
        entityType: 'Invoice',
        entityId: id,
        action: 'credit_note',
        summary,
        changes: { after: { creditNote: number, total: totals.total } },
      });
    });
    return this.detail(id, user);
  }

  /** Locks the invoice row until the transaction ends (404 when it does not exist). */
  async lock(tx: Tx, id: number) {
    const [row] = await tx.query(
      this.prisma.client.raw.sql`
        SELECT id FROM "Invoice" WHERE id = ${id}::int FOR UPDATE
      `
        .returnsRow({ id: 'pg/int4@1' })
        .build(),
    );
    if (!row) throw new NotFoundException('Record not found.');
    return (await tx.orm.public.Invoice.first({ id: row.id }))!;
  }

  /**
   * Totals (frozen when issued, calculated from the lines for drafts), credit notes, counted
   * payments and the balance, per invoice. Summed in SQL, never as floating point.
   */
  async figures(
    ids: readonly number[],
    tx?: Tx,
  ): Promise<Map<number, InvoiceFigures>> {
    if (ids.length === 0) return new Map();
    const plan = this.prisma.client.raw.sql`
      SELECT
        i.id AS "invoiceId",
        COALESCE(i.subtotal, l.subtotal)::text AS "subtotal",
        COALESCE(i."taxTotal", l.tax)::text AS "tax",
        COALESCE(i.total, l.subtotal + l.tax)::text AS "total",
        cn.credited::text AS "credited",
        al.paid::text AS "paid",
        (CASE WHEN i.status = 'issued' THEN i.total - cn.credited - al.paid
              ELSE 0 END)::numeric(14, 2)::text AS "balance"
      FROM "Invoice" i
      CROSS JOIN LATERAL (
        SELECT
          COALESCE(SUM(a.net), 0)::numeric(14, 2) AS subtotal,
          COALESCE(SUM(round(a.net * il."taxRate" / 100, 2)), 0)::numeric(14, 2) AS tax
        FROM "InvoiceLine" il
        CROSS JOIN LATERAL (SELECT round(il.quantity * il."unitPrice", 2) AS net) a
        WHERE il."invoiceId" = i.id
      ) l
      CROSS JOIN LATERAL (
        SELECT COALESCE(SUM(c.total), 0)::numeric(14, 2) AS credited
        FROM "CreditNote" c WHERE c."invoiceId" = i.id AND c.status = 'issued'
      ) cn
      CROSS JOIN LATERAL (
        SELECT COALESCE(SUM(pa.amount), 0)::numeric(14, 2) AS paid
        FROM "PaymentAllocation" pa
        JOIN "Payment" p ON p.id = pa."paymentId"
        WHERE pa."invoiceId" = i.id AND p.status NOT IN ('bounced', 'cancelled')
      ) al
      WHERE i.id = ANY (string_to_array(${idList(ids)}::text, ',')::int[])
    `
      .returnsRow({
        invoiceId: 'pg/int4@1',
        subtotal: 'pg/text@1',
        tax: 'pg/text@1',
        total: 'pg/text@1',
        credited: 'pg/text@1',
        paid: 'pg/text@1',
        balance: 'pg/text@1',
      })
      .build();
    const rows = tx
      ? await tx.query(plan)
      : await this.prisma.client.runtime().query(plan);
    return new Map(
      rows.map(({ invoiceId, ...figures }) => [invoiceId, figures]),
    );
  }

  /** List rows: no lines, payments or credit notes. */
  async summaries(ids: number[]) {
    if (ids.length === 0) return [];
    const { orm } = this.prisma.client;
    const today = nairobiToday();
    const invoices = await orm.public.Invoice.where((i) => i.id.in(ids)).all();
    const [parties, shipments, figures, openDisputes] = await Promise.all([
      orm.public.Party.where((p) =>
        p.id.in([...new Set(invoices.map((i) => i.customerId))]),
      ).all(),
      orm.public.Shipment.where((s) =>
        s.id.in([...new Set(invoices.map((i) => i.shipmentId))]),
      ).all(),
      this.figures(ids),
      orm.public.Dispute.where({ status: 'open' })
        .where((d) => d.invoiceId.in(ids))
        .all(),
    ]);
    const byId = new Map(invoices.map((i) => [i.id, i]));
    return ids.map((id) => {
      const i = byId.get(id)!;
      const figure = figures.get(id)!;
      const customer = parties.find((p) => p.id === i.customerId)!;
      const shipment = shipments.find((s) => s.id === i.shipmentId)!;
      return {
        id: i.id,
        number: i.number,
        status: i.status,
        state: invoiceState(
          {
            status: i.status,
            total: figure.total,
            balance: figure.balance,
            dueDate: i.dueDate,
          },
          today,
        ),
        shipment: { id: shipment.id, reference: shipment.reference },
        customer: { id: customer.id, name: customer.name },
        currency: 'KES' as const,
        issueDate: i.issueDate,
        dueDate: i.dueDate,
        ...figure,
        openDisputes: openDisputes.filter((d) => d.invoiceId === id).length,
        createdAt: i.createdAt,
        updatedAt: i.updatedAt,
      };
    });
  }

  /** The detail view. Payment details need `payments.view`; credit decisions need billing view. */
  private async detail(id: number, user: Principal) {
    const { orm } = this.prisma.client;
    const [summary] = await this.summaries([id]);
    const invoice = (await orm.public.Invoice.first({ id }))!;
    const showPayments = user.permissions.includes(PAYMENTS_VIEW);
    const showCredit = user.permissions.includes(BILLING_VIEW);
    const [
      customer,
      shipment,
      lines,
      creditNotes,
      allocations,
      checks,
      disputes,
    ] = await Promise.all([
      orm.public.Party.first({ id: invoice.customerId }),
      orm.public.Shipment.first({ id: invoice.shipmentId }),
      orm.public.InvoiceLine.where({ invoiceId: id })
        .orderBy((l) => l.sortOrder.asc())
        .all(),
      orm.public.CreditNote.where({ invoiceId: id, status: 'issued' })
        .orderBy((c) => c.id.asc())
        .all(),
      showPayments
        ? orm.public.PaymentAllocation.where({ invoiceId: id })
            .orderBy((a) => a.id.asc())
            .all()
        : Promise.resolve([]),
      showCredit
        ? orm.public.CreditCheck.where({ invoiceId: id })
            .orderBy((c) => c.decidedAt.asc())
            .all()
        : Promise.resolve([]),
      this.disputes.forSubject({ invoiceId: id }),
    ]);
    const noteIds = creditNotes.map((c) => c.id);
    const paymentIds = [...new Set(allocations.map((a) => a.paymentId))];
    const [noteLines, payments, lineAmounts, booking, siblings] =
      await Promise.all([
        noteIds.length
          ? orm.public.CreditNoteLine.where((l) => l.creditNoteId.in(noteIds))
              .orderBy((l) => l.sortOrder.asc())
              .all()
          : Promise.resolve([]),
        paymentIds.length
          ? orm.public.Payment.where((p) => p.id.in(paymentIds)).all()
          : Promise.resolve([]),
        this.lineAmounts(id),
        shipment!.bookingId
          ? orm.public.Booking.first({ id: shipment!.bookingId })
          : Promise.resolve(null),
        orm.public.Invoice.where({ shipmentId: invoice.shipmentId })
          .orderBy((i) => i.id.asc())
          .all(),
      ]);
    const bookingShipments = booking
      ? (await orm.public.Shipment.where({ bookingId: booking.id }).all())
          .length
      : 0;
    const quotation = booking?.quotationId
      ? await orm.public.Quotation.first({ id: booking.quotationId })
      : null;
    const userIds = [
      ...new Set(
        [
          invoice.createdById,
          invoice.issuedById,
          ...creditNotes.map((c) => c.issuedById),
          ...allocations.map((a) => a.allocatedById),
          ...checks.map((c) => c.decidedById),
        ].filter((u): u is number => u !== null),
      ),
    ];
    const users = userIds.length
      ? await orm.public.User.where((u) => u.id.in(userIds)).all()
      : [];
    const person = (userId: number | null) => {
      const found =
        userId === null ? undefined : users.find((u) => u.id === userId);
      return found ? { id: found.id, name: found.name ?? found.email } : null;
    };
    const lineView = (line: {
      id: number;
      description: string;
      quantity: string;
      unitPrice: string;
      taxCategory: string;
      taxRate: string;
    }) => ({
      id: line.id,
      description: line.description,
      quantity: line.quantity,
      unitPrice: line.unitPrice,
      taxCategory: line.taxCategory,
      taxRate: line.taxRate,
    });
    const earlierInvoices = siblings.filter(
      (s) => s.id < id && s.status !== 'cancelled',
    );

    return {
      ...summary,
      customerName: invoice.customerName,
      customerKraPin: invoice.customerKraPin,
      customerTermsDays: customer!.paymentTermsDays,
      customerArchived: customer!.archivedAt !== null,
      notes: invoice.notes,
      supplementary: earlierInvoices.length > 0,
      otherInvoices: siblings
        .filter((s) => s.id !== id)
        .map((s) => ({ id: s.id, number: s.number, status: s.status })),
      booking: booking
        ? {
            reference: booking.reference,
            shipmentCount: bookingShipments,
            quotation: quotation ? { reference: quotation.reference } : null,
          }
        : null,
      etims: {
        status: invoice.etimsStatus,
        reference: invoice.etimsReference,
      },
      issuedAt: invoice.issuedAt,
      issuedBy: person(invoice.issuedById),
      createdBy: person(invoice.createdById),
      cancelledAt: invoice.cancelledAt,
      cancellationReason: invoice.cancellationReason,
      lines: lines.map((line) => ({
        ...lineView(line),
        chargeTypeId: line.chargeTypeId,
        isDisbursement: line.isDisbursement,
        amounts: lineAmounts.get(line.id) ?? {
          net: '0.00',
          tax: '0.00',
          total: '0.00',
        },
      })),
      creditNotes: creditNotes.map((c) => ({
        id: c.id,
        number: c.number,
        reason: c.reason,
        issueDate: c.issueDate,
        subtotal: c.subtotal,
        tax: c.taxTotal,
        total: c.total,
        issuedAt: c.issuedAt,
        issuedBy: person(c.issuedById),
        lines: noteLines
          .filter((l) => l.creditNoteId === c.id)
          .map((l) => ({ ...lineView(l), invoiceLineId: l.invoiceLineId })),
      })),
      // Absent without `payments.view`: the paid amount above is still shown.
      ...(showPayments
        ? {
            allocations: allocations.map((a) => {
              const payment = payments.find((p) => p.id === a.paymentId)!;
              return {
                id: a.id,
                amount: a.amount,
                counts: paymentCounts(payment.status),
                allocatedAt: a.allocatedAt,
                allocatedBy: person(a.allocatedById),
                payment: {
                  id: payment.id,
                  reference: payment.reference,
                  method: payment.method,
                  status: payment.status,
                  receivedAt: payment.receivedAt,
                },
              };
            }),
          }
        : {}),
      ...(showCredit
        ? {
            creditChecks: checks.map((c) => ({
              decision: c.decision,
              reason: c.reason,
              exposure: c.exposure,
              creditLimit: c.creditLimit,
              attemptedAmount: c.attemptedAmount,
              decidedBy: person(c.decidedById),
              decidedAt: c.decidedAt,
            })),
          }
        : {}),
      disputes,
    };
  }

  private async lineAmounts(invoiceId: number) {
    const plan = this.prisma.client.raw.sql`
      SELECT
        il.id AS "lineId",
        a.net::text AS "net",
        t.tax::text AS "tax",
        (a.net + t.tax)::text AS "total"
      FROM "InvoiceLine" il
      CROSS JOIN LATERAL (SELECT round(il.quantity * il."unitPrice", 2) AS net) a
      CROSS JOIN LATERAL (SELECT round(a.net * il."taxRate" / 100, 2) AS tax) t
      WHERE il."invoiceId" = ${invoiceId}::int
    `
      .returnsRow({
        lineId: 'pg/int4@1',
        net: 'pg/text@1',
        tax: 'pg/text@1',
        total: 'pg/text@1',
      })
      .build();
    const rows = await this.prisma.client.runtime().query(plan);
    return new Map(rows.map(({ lineId, ...amounts }) => [lineId, amounts]));
  }

  private async creditNoteTotals(tx: Tx, creditNoteId: number) {
    const [row] = await tx.query(
      this.prisma.client.raw.sql`
        SELECT
          COALESCE(SUM(a.net), 0)::numeric(14, 2)::text AS "subtotal",
          COALESCE(SUM(round(a.net * l."taxRate" / 100, 2)), 0)::numeric(14, 2)::text AS "tax",
          COALESCE(SUM(a.net + round(a.net * l."taxRate" / 100, 2)), 0)::numeric(14, 2)::text AS "total"
        FROM "CreditNoteLine" l
        CROSS JOIN LATERAL (SELECT round(l.quantity * l."unitPrice", 2) AS net) a
        WHERE l."creditNoteId" = ${creditNoteId}::int
      `
        .returnsRow({
          subtotal: 'pg/text@1',
          tax: 'pg/text@1',
          total: 'pg/text@1',
        })
        .build(),
    );
    return row;
  }

  /**
   * The customer of new invoicing work, locked FOR KEY SHARE so a concurrent archive waits or is
   * seen. On-hold and closed customers can still be invoiced for work already done; archived ones
   * must be restored first.
   */
  private async requireInvoiceableCustomer(tx: Tx, customerId: number) {
    await tx.query(
      this.prisma.client.raw.sql`
        SELECT id FROM "Party" WHERE id = ${customerId}::int FOR KEY SHARE
      `
        .returnsRow({ id: 'pg/int4@1' })
        .build(),
    );
    const customer = (await tx.orm.public.Party.first({ id: customerId }))!;
    if (customer.archivedAt !== null) {
      throw new ConflictException({
        message: `${customer.name} is archived, so they cannot be invoiced. Restore the customer first.`,
        details: [
          { field: 'customerId', messages: ['This customer is archived.'] },
        ],
      });
    }
    return customer;
  }

  /** The accepted quotation behind a shipment's booking, if any. */
  private async quotationOf(tx: Tx, shipment: { bookingId: number | null }) {
    if (!shipment.bookingId) return null;
    const booking = await tx.orm.public.Booking.first({
      id: shipment.bookingId,
    });
    if (!booking?.quotationId) return null;
    const quotation = await tx.orm.public.Quotation.first({
      id: booking.quotationId,
    });
    return quotation?.status === 'accepted' ? quotation : null;
  }

  private async quotationLines(tx: Tx, quotationId: number) {
    const lines = await tx.orm.public.QuotationLine.where({ quotationId })
      .orderBy((l) => l.sortOrder.asc())
      .all();
    const disbursing = await this.disbursementTypes(
      tx,
      lines.map((l) => l.chargeTypeId),
    );
    return lines.map((line, index) => ({
      chargeTypeId: line.chargeTypeId,
      description: line.description,
      quantity: line.quantity,
      unitPrice: line.unitPrice,
      taxCategory: line.taxCategory,
      taxRate: line.taxRate,
      isDisbursement:
        line.chargeTypeId !== null && disbursing.has(line.chargeTypeId),
      sortOrder: index,
    }));
  }

  private async disbursementTypes(tx: Tx, ids: (number | null)[]) {
    const wanted = [...new Set(ids.filter((id): id is number => id !== null))];
    if (wanted.length === 0) return new Set<number>();
    const types = await tx.orm.public.ChargeType.where((c) =>
      c.id.in(wanted),
    ).all();
    return new Set(types.filter((t) => t.isDisbursement).map((t) => t.id));
  }

  /** Checks charge types and fills in the default tax category and disbursement flag. */
  private async resolveLines(tx: Tx, lines: readonly InvoiceLineDto[]) {
    const base = await this.resolveBase(tx, lines);
    const disbursing = await this.disbursementTypes(
      tx,
      base.map((l) => l.chargeTypeId),
    );
    return base.map((line, index) => ({
      ...line,
      isDisbursement:
        lines[index].isDisbursement ??
        (line.chargeTypeId !== null && disbursing.has(line.chargeTypeId)),
    }));
  }

  private async resolveCreditLines(
    tx: Tx,
    invoiceId: number,
    lines: readonly CreditNoteLineDto[],
  ) {
    const base = await this.resolveBase(tx, lines);
    const invoiceLines = await tx.orm.public.InvoiceLine.where({
      invoiceId,
    }).all();
    const problems: FieldProblem[] = [];
    lines.forEach((line, index) => {
      if (
        line.invoiceLineId &&
        !invoiceLines.some((l) => l.id === line.invoiceLineId)
      ) {
        problems.push({
          field: `lines.${index}.invoiceLineId`,
          messages: ['Select a line of this invoice.'],
        });
      }
    });
    this.assertValid(problems);
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    return base.map(({ chargeTypeId, ...line }, index) => ({
      ...line,
      invoiceLineId: lines[index].invoiceLineId ?? null,
    }));
  }

  private async resolveBase(
    tx: Tx,
    lines: readonly (Omit<InvoiceLineDto, 'chargeTypeId'> & {
      chargeTypeId?: number | null;
    })[],
  ): Promise<ResolvedLine[]> {
    const chargeTypeIds = [
      ...new Set(
        lines.flatMap((l) => (l.chargeTypeId ? [l.chargeTypeId] : [])),
      ),
    ];
    const chargeTypes = chargeTypeIds.length
      ? await tx.orm.public.ChargeType.where((c) =>
          c.id.in(chargeTypeIds),
        ).all()
      : [];
    const problems: FieldProblem[] = [];
    const resolved = lines.map((line, index) => {
      const chargeType = line.chargeTypeId
        ? chargeTypes.find((c) => c.id === line.chargeTypeId)
        : undefined;
      if (line.chargeTypeId && (!chargeType || !chargeType.isActive)) {
        problems.push({
          field: `lines.${index}.chargeTypeId`,
          messages: ['Select an active charge type.'],
        });
      }
      return {
        chargeTypeId: line.chargeTypeId ?? null,
        description: line.description,
        quantity: quantity(line.quantity),
        unitPrice: asMoney(line.unitPrice),
        taxCategory:
          line.taxCategory ?? chargeType?.defaultTaxCategory ?? 'standard',
        taxRate: percent(line.taxRate),
        sortOrder: index,
      };
    });
    this.assertValid(problems);
    return resolved;
  }

  private async insertLines(
    tx: Tx,
    invoiceId: number,
    lines: readonly (ResolvedLine & { isDisbursement: boolean })[],
  ) {
    for (const line of lines) {
      await tx.orm.public.InvoiceLine.create({ invoiceId, ...line });
    }
  }

  private requireDraft(status: string) {
    if (status === 'cancelled') {
      throw new ConflictException('This draft invoice has been cancelled.');
    }
    if (status !== 'draft') {
      throw new ConflictException(
        'Only draft invoices can be changed. Correct an issued invoice with a credit note.',
      );
    }
  }

  private assertValid(problems: FieldProblem[]): void {
    if (problems.length > 0) throw validationFailed(problems);
  }

  private lineSnapshot(line: {
    chargeTypeId: number | null;
    description: string;
    quantity: string;
    unitPrice: string;
    taxCategory: string;
    taxRate: string;
  }) {
    return {
      chargeTypeId: line.chargeTypeId,
      description: line.description,
      quantity: line.quantity,
      unitPrice: line.unitPrice,
      taxCategory: line.taxCategory,
      taxRate: line.taxRate,
    };
  }

  /** Plain JSON for the audit log (dates become ISO strings). */
  private json<T>(value: T) {
    return JSON.parse(JSON.stringify(value)) as {
      readonly [key: string]: string | number | boolean | null;
    };
  }
}
