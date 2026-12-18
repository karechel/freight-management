import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { Numeric } from '@prisma/orm-postgres/target/codec-types';
import { AuditService } from '../audit/audit.service.js';
import type { Principal } from '../auth/auth.decorators.js';
import { normalizeDecimal } from '../common/decimal-fields.js';
import type { Page } from '../common/pagination.dto.js';
import {
  validationFailed,
  type FieldProblem,
} from '../common/validation-exception.js';
import { requirePartyWithRole } from '../parties/party-checks.js';
import { containsPattern } from '../parties/party-rules.js';
import { PrismaService, type Tx } from '../prisma/prisma.service.js';
import { MAX_TOTAL } from '../quotations/quotation-rules.js';
import { ReferencesService } from '../references/references.service.js';
import {
  allocationProblems,
  cents,
  kes,
  money,
  paymentActionProblem,
  paymentCounts,
  type AllocatableInvoice,
  type AllocationRequest,
  type PaymentAction,
} from './finance-rules.js';
import { InvoicesService } from './invoices.service.js';
import type {
  AllocatePaymentDto,
  BouncePaymentDto,
  ClearPaymentDto,
  CreatePaymentDto,
  ListPaymentsQueryDto,
} from './payments.dto.js';
import type { ReasonDto } from './invoices.dto.js';

type Money = Numeric<14, 2>;
const asMoney = (value: string) => normalizeDecimal(value, 2) as Money;
const idList = (ids: readonly number[]) => ids.join(',');

type PaymentRow = NonNullable<
  Awaited<ReturnType<Tx['orm']['public']['Payment']['first']>>
>;

/**
 * Payments received from customers (Phase 4B, repository owner, 2026-12-03): cheques and bank
 * transfers only. A payment is split across the customer's issued invoices by allocations; what is
 * not allocated stays as customer credit. Bounced and cancelled payments stop counting, so the
 * invoices they paid are owed again. Allocations never exceed the payment or an invoice's balance:
 * the payment row and the invoice rows are locked while they are checked.
 */
@Injectable()
export class PaymentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly references: ReferencesService,
    private readonly invoices: InvoicesService,
  ) {}

  async list(query: ListPaymentsQueryDto) {
    const { client } = this.prisma;
    const customerId = query.customerId ?? 0;
    const status = query.status ?? '';
    const method = query.method ?? '';
    const unallocated = query.unallocated ?? '';
    const unreconciled = query.reconciled === 'no' ? 'yes' : '';
    const pattern = query.q ? containsPattern(query.q) : '';
    const plan = client.raw.sql`
      WITH matching AS (
        SELECT p.id, p."receivedAt"
        FROM "Payment" p
        JOIN "Party" c ON c.id = p."customerId"
        WHERE (${customerId}::int = 0 OR p."customerId" = ${customerId}::int)
          AND (${status}::text = '' OR p.status = ${status}::text)
          AND (${method}::text = '' OR p.method = ${method}::text)
          AND (${unallocated}::text = '' OR (
                p.status IN ('received', 'cleared')
                AND p.amount > (SELECT COALESCE(SUM(pa.amount), 0)
                                FROM "PaymentAllocation" pa WHERE pa."paymentId" = p.id)))
          AND (${unreconciled}::text = '' OR (p.status = 'cleared' AND p."reconciledAt" IS NULL))
          AND (${pattern}::text = ''
                OR p.reference ILIKE ${pattern}::text
                OR p."externalReference" ILIKE ${pattern}::text
                OR p."chequeNumber" ILIKE ${pattern}::text
                OR c.name ILIKE ${pattern}::text)
      )
      SELECT
        (SELECT COUNT(*)::int FROM matching) AS "total",
        COALESCE((
          SELECT json_agg(page.id)::text FROM (
            SELECT id FROM matching
            ORDER BY "receivedAt" DESC, id DESC
            LIMIT ${query.limit}::int OFFSET ${query.offset}::int
          ) page
        ), '[]') AS "ids"
    `
      .returnsRow({ total: 'pg/int4@1', ids: 'pg/text@1' })
      .build();
    const [{ total, ids: idsJson }] = await client.runtime().query(plan);
    const items = await this.views(JSON.parse(idsJson) as number[]);
    return { items, total } satisfies Page<unknown>;
  }

  async getOne(id: number) {
    const [view] = await this.views([id]);
    if (!view) throw new NotFoundException('Record not found.');
    return view;
  }

  async create(dto: CreatePaymentDto, user: Principal) {
    const receivedAt = new Date(dto.receivedAt);
    const problems: FieldProblem[] = [];
    if (receivedAt.getTime() > Date.now()) {
      problems.push({
        field: 'receivedAt',
        messages: ['This date cannot be in the future.'],
      });
    }
    if (cents(dto.amount) <= 0n) {
      problems.push({
        field: 'amount',
        messages: ['Enter an amount above zero.'],
      });
    } else if (cents(dto.amount) > cents(MAX_TOTAL)) {
      problems.push({
        field: 'amount',
        messages: ['The amount is too large.'],
      });
    }
    if (dto.method === 'bank_transfer' && !dto.externalReference) {
      problems.push({
        field: 'externalReference',
        messages: ["Enter the bank's reference for the transfer."],
      });
    }
    if (dto.method === 'cheque') {
      if (!dto.chequeNumber) {
        problems.push({
          field: 'chequeNumber',
          messages: ['Enter the cheque number.'],
        });
      }
      if (!dto.chequeBank) {
        problems.push({
          field: 'chequeBank',
          messages: ['Enter the bank the cheque is drawn on.'],
        });
      }
    }
    this.assertValid(problems);

    const id = await this.prisma.client.transaction(async (tx) => {
      await tx.query(
        this.prisma.client.raw.sql`
          SELECT id FROM "Party" WHERE id = ${dto.customerId}::int FOR KEY SHARE
        `
          .returnsRow({ id: 'pg/int4@1' })
          .build(),
      );
      const customer = await requirePartyWithRole(
        tx,
        dto.customerId,
        'customer',
        'customerId',
      );
      if (customer.archivedAt !== null) {
        throw new ConflictException({
          message: `${customer.name} is archived. Restore the customer before recording a payment from them.`,
          details: [
            { field: 'customerId', messages: ['This customer is archived.'] },
          ],
        });
      }
      const bankReference =
        dto.method === 'bank_transfer' ? dto.externalReference! : null;
      if (bankReference) {
        const existing = await tx.orm.public.Payment.where({
          method: 'bank_transfer',
          externalReference: bankReference,
        })
          .where((p) => p.status.neq('cancelled'))
          .first();
        if (existing) {
          throw new ConflictException({
            message: `This bank transfer is already recorded as ${existing.reference}.`,
            details: [
              {
                field: 'externalReference',
                messages: [`Already recorded as ${existing.reference}.`],
              },
            ],
          });
        }
      }

      const payments = tx.orm.public.Payment;
      const reference = await this.references.generate(tx, 'payment', {
        isTaken: async (candidate) =>
          (await payments.where({ reference: candidate }).first()) !== null,
      });
      const now = new Date();
      const cheque = dto.method === 'cheque';
      const payment = await payments.create({
        reference,
        customerId: dto.customerId,
        method: dto.method,
        amount: asMoney(dto.amount),
        receivedAt,
        externalReference: dto.externalReference ?? null,
        chequeNumber: cheque ? dto.chequeNumber! : null,
        chequeBank: cheque ? dto.chequeBank! : null,
        chequeDate: cheque ? (dto.chequeDate ?? null) : null,
        // A bank transfer is in the account when it is recorded; a cheque clears later.
        status: cheque ? 'received' : 'cleared',
        clearedAt: cheque ? null : receivedAt,
        bouncedAt: null,
        bounceReason: null,
        reconciledAt: null,
        reconciledById: null,
        cancelledAt: null,
        cancellationReason: null,
        notes: dto.notes ?? null,
        recordedById: user.id,
        createdAt: now,
        updatedAt: now,
      });
      await this.audit.record(tx, {
        actorUserId: user.id,
        entityType: 'Payment',
        entityId: payment.id,
        action: 'create',
        summary: `${reference} recorded: ${dto.method === 'cheque' ? 'cheque' : 'bank transfer'} of ${kes(payment.amount)} from ${customer.name}`,
        changes: this.json({
          after: {
            customerId: payment.customerId,
            method: payment.method,
            amount: payment.amount,
            receivedAt: payment.receivedAt,
            externalReference: payment.externalReference,
            chequeNumber: payment.chequeNumber,
            chequeBank: payment.chequeBank,
            chequeDate: payment.chequeDate,
            status: payment.status,
          },
        }),
      });
      if (dto.allocations?.length) {
        await this.applyAllocations(tx, payment, dto.allocations, user);
      }
      return payment.id;
    });
    return this.getOne(id);
  }

  async allocate(id: number, dto: AllocatePaymentDto, user: Principal) {
    await this.prisma.client.transaction(async (tx) => {
      const payment = await this.lock(tx, id);
      if (!paymentCounts(payment.status)) {
        throw new ConflictException(
          `This payment is ${payment.status}, so it cannot be allocated.`,
        );
      }
      await this.applyAllocations(tx, payment, dto.allocations, user);
    });
    return this.getOne(id);
  }

  /**
   * Takes an allocation back, for example before crediting a paid invoice: the money becomes
   * customer credit again. The removal and its reason are kept in the audit log.
   */
  async removeAllocation(
    id: number,
    allocationId: number,
    dto: ReasonDto,
    user: Principal,
  ) {
    await this.prisma.client.transaction(async (tx) => {
      const payment = await this.lock(tx, id);
      const allocation = await tx.orm.public.PaymentAllocation.first({
        id: allocationId,
      });
      if (!allocation || allocation.paymentId !== id) {
        throw new NotFoundException('Record not found.');
      }
      if (!paymentCounts(payment.status)) {
        throw new ConflictException(
          `This payment is ${payment.status}, so its allocations no longer count; there is nothing to undo.`,
        );
      }
      // Invoice locked too, the same order as allocating (payment, then invoice).
      const invoice = await this.invoices.lock(tx, allocation.invoiceId);
      await tx.orm.public.PaymentAllocation.where({
        id: allocationId,
      }).deleteAll();
      await tx.orm.public.Payment.where({ id }).update({
        updatedAt: new Date(),
      });
      const summary = `${payment.reference}: ${kes(allocation.amount)} taken back from ${invoice.number}: ${dto.reason}`;
      const changes = this.json({
        before: {
          payment: payment.reference,
          invoice: invoice.number,
          amount: allocation.amount,
        },
        after: { reason: dto.reason },
      });
      await this.audit.record(tx, {
        actorUserId: user.id,
        entityType: 'Payment',
        entityId: id,
        action: 'unallocate',
        summary,
        changes,
      });
      await this.audit.record(tx, {
        actorUserId: user.id,
        entityType: 'Invoice',
        entityId: invoice.id,
        action: 'payment_unallocated',
        summary,
        changes,
      });
    });
    return this.getOne(id);
  }

  clear(id: number, dto: ClearPaymentDto, user: Principal) {
    return this.act(id, 'clear', user, { at: dto.clearedAt });
  }

  bounce(id: number, dto: BouncePaymentDto, user: Principal) {
    return this.act(id, 'bounce', user, {
      at: dto.bouncedAt,
      reason: dto.reason,
    });
  }

  cancel(id: number, dto: ReasonDto, user: Principal) {
    return this.act(id, 'cancel', user, { reason: dto.reason });
  }

  reconcile(id: number, user: Principal) {
    return this.act(id, 'reconcile', user, {});
  }

  private async act(
    id: number,
    action: PaymentAction,
    user: Principal,
    input: { at?: string; reason?: string },
  ) {
    await this.prisma.client.transaction(async (tx) => {
      const payment = await this.lock(tx, id);
      const problem = paymentActionProblem(
        {
          status: payment.status,
          method: payment.method,
          reconciled: payment.reconciledAt !== null,
        },
        action,
      );
      if (problem) throw new ConflictException(problem);

      const now = new Date();
      const at = input.at ? new Date(input.at) : now;
      if (action === 'clear' || action === 'bounce') {
        const field = action === 'clear' ? 'clearedAt' : 'bouncedAt';
        if (at.getTime() > now.getTime()) {
          this.assertValid([
            { field, messages: ['This date cannot be in the future.'] },
          ]);
        }
        if (at.getTime() < payment.receivedAt.getTime()) {
          this.assertValid([
            {
              field,
              messages: ['Cannot be before the payment was received.'],
            },
          ]);
        }
      }
      const patch =
        action === 'clear'
          ? { status: 'cleared' as const, clearedAt: at }
          : action === 'bounce'
            ? {
                status: 'bounced' as const,
                bouncedAt: at,
                bounceReason: input.reason!,
              }
            : action === 'cancel'
              ? {
                  status: 'cancelled' as const,
                  cancelledAt: now,
                  cancellationReason: input.reason!,
                }
              : { reconciledAt: now, reconciledById: user.id };
      await tx.orm.public.Payment.where({ id }).update({
        ...patch,
        updatedAt: now,
      });
      const amount = kes(payment.amount);
      const summary = {
        clear: `${payment.reference}: cheque of ${amount} cleared`,
        bounce: `${payment.reference}: cheque of ${amount} bounced: ${input.reason}`,
        cancel: `${payment.reference}: payment of ${amount} cancelled: ${input.reason}`,
        reconcile: `${payment.reference}: reconciled with the bank statement`,
      }[action];
      await this.audit.record(tx, {
        actorUserId: user.id,
        entityType: 'Payment',
        entityId: id,
        action,
        summary,
        changes: this.json({
          before: {
            status: payment.status,
            reconciledAt: payment.reconciledAt,
          },
          after: patch,
        }),
      });
      // A bounced or cancelled payment no longer pays its invoices: say so in their history.
      if (action === 'bounce' || action === 'cancel') {
        const allocations = await tx.orm.public.PaymentAllocation.where({
          paymentId: id,
        }).all();
        for (const allocation of allocations) {
          await this.audit.record(tx, {
            actorUserId: user.id,
            entityType: 'Invoice',
            entityId: allocation.invoiceId,
            action:
              action === 'bounce' ? 'payment_bounced' : 'payment_cancelled',
            summary: `${summary} (${kes(allocation.amount)} of it was allocated to this invoice and is owed again)`,
            changes: {
              after: { payment: payment.reference, amount: allocation.amount },
            },
          });
        }
      }
    });
    return this.getOne(id);
  }

  /**
   * Checks and saves allocations of a locked payment. Invoices are locked in id order (the same
   * lock credit notes take), so balances cannot change while they are checked.
   */
  private async applyAllocations(
    tx: Tx,
    payment: PaymentRow,
    requests: readonly AllocationRequest[],
    user: Principal,
  ) {
    const ids = [...new Set(requests.map((r) => r.invoiceId))].sort(
      (a, b) => a - b,
    );
    await tx.query(
      this.prisma.client.raw.sql`
        SELECT id FROM "Invoice"
        WHERE id = ANY (string_to_array(${idList(ids)}::text, ',')::int[])
        ORDER BY id
        FOR UPDATE
      `
        .returnsRow({ id: 'pg/int4@1' })
        .build(),
    );
    const [rows, figures, existing] = await Promise.all([
      tx.orm.public.Invoice.where((i) => i.id.in(ids)).all(),
      this.invoices.figures(ids, tx),
      tx.orm.public.PaymentAllocation.where({ paymentId: payment.id }).all(),
    ]);
    const invoices = new Map<number, AllocatableInvoice>(
      rows.map((i) => [
        i.id,
        {
          id: i.id,
          number: i.number,
          customerId: i.customerId,
          status: i.status,
          balance: figures.get(i.id)!.balance,
        },
      ]),
    );
    const allocated = existing.reduce((sum, a) => sum + cents(a.amount), 0n);
    this.assertValid(
      allocationProblems(requests, invoices, {
        customerId: payment.customerId,
        unallocated: money(cents(payment.amount) - allocated),
      }),
    );

    const now = new Date();
    for (const request of requests) {
      const invoice = invoices.get(request.invoiceId)!;
      const earlier = existing.find((a) => a.invoiceId === request.invoiceId);
      if (earlier) {
        await tx.orm.public.PaymentAllocation.where({ id: earlier.id }).update({
          amount: money(cents(earlier.amount) + cents(request.amount)) as Money,
          allocatedAt: now,
          allocatedById: user.id,
        });
      } else {
        await tx.orm.public.PaymentAllocation.create({
          paymentId: payment.id,
          invoiceId: request.invoiceId,
          amount: asMoney(request.amount),
          allocatedAt: now,
          allocatedById: user.id,
        });
      }
      const summary = `${payment.reference}: ${kes(request.amount)} allocated to ${invoice.number}`;
      const changes = {
        after: {
          payment: payment.reference,
          invoice: invoice.number,
          amount: normalizeDecimal(request.amount, 2),
        },
      };
      await this.audit.record(tx, {
        actorUserId: user.id,
        entityType: 'Payment',
        entityId: payment.id,
        action: 'allocate',
        summary,
        changes,
      });
      await this.audit.record(tx, {
        actorUserId: user.id,
        entityType: 'Invoice',
        entityId: invoice.id,
        action: 'payment_allocated',
        summary,
        changes,
      });
    }
    await tx.orm.public.Payment.where({ id: payment.id }).update({
      updatedAt: now,
    });
  }

  private async lock(tx: Tx, id: number) {
    const [row] = await tx.query(
      this.prisma.client.raw.sql`
        SELECT id FROM "Payment" WHERE id = ${id}::int FOR UPDATE
      `
        .returnsRow({ id: 'pg/int4@1' })
        .build(),
    );
    if (!row) throw new NotFoundException('Record not found.');
    return (await tx.orm.public.Payment.first({ id: row.id }))!;
  }

  private async views(ids: number[]) {
    if (ids.length === 0) return [];
    const { orm } = this.prisma.client;
    const payments = await orm.public.Payment.where((p) => p.id.in(ids)).all();
    if (payments.length === 0) return [];
    const allocations = await orm.public.PaymentAllocation.where((a) =>
      a.paymentId.in(ids),
    )
      .orderBy((a) => a.id.asc())
      .all();
    const invoiceIds = [...new Set(allocations.map((a) => a.invoiceId))];
    const userIds = [
      ...new Set(
        [
          ...payments.map((p) => p.recordedById),
          ...payments.map((p) => p.reconciledById),
          ...allocations.map((a) => a.allocatedById),
        ].filter((u): u is number => u !== null),
      ),
    ];
    const [parties, invoices, users] = await Promise.all([
      orm.public.Party.where((p) =>
        p.id.in([...new Set(payments.map((p) => p.customerId))]),
      ).all(),
      invoiceIds.length
        ? orm.public.Invoice.where((i) => i.id.in(invoiceIds)).all()
        : Promise.resolve([]),
      userIds.length
        ? orm.public.User.where((u) => u.id.in(userIds)).all()
        : Promise.resolve([]),
    ]);
    const person = (userId: number | null) => {
      const found =
        userId === null ? undefined : users.find((u) => u.id === userId);
      return found ? { id: found.id, name: found.name ?? found.email } : null;
    };
    const byId = new Map(payments.map((p) => [p.id, p]));
    return ids.flatMap((id) => {
      const p = byId.get(id);
      if (!p) return [];
      const customer = parties.find((c) => c.id === p.customerId)!;
      const own = allocations.filter((a) => a.paymentId === id);
      const allocated = own.reduce((sum, a) => sum + cents(a.amount), 0n);
      const counts = paymentCounts(p.status);
      return [
        {
          id: p.id,
          reference: p.reference,
          customer: { id: customer.id, name: customer.name },
          method: p.method,
          currency: 'KES' as const,
          amount: p.amount,
          allocated: money(allocated),
          // Nothing is left to allocate on a bounced or cancelled payment.
          unallocated: counts ? money(cents(p.amount) - allocated) : '0.00',
          counts,
          receivedAt: p.receivedAt,
          externalReference: p.externalReference,
          cheque:
            p.method === 'cheque'
              ? {
                  number: p.chequeNumber,
                  bank: p.chequeBank,
                  date: p.chequeDate,
                }
              : null,
          status: p.status,
          clearedAt: p.clearedAt,
          bouncedAt: p.bouncedAt,
          bounceReason: p.bounceReason,
          cancelledAt: p.cancelledAt,
          cancellationReason: p.cancellationReason,
          reconciledAt: p.reconciledAt,
          reconciledBy: person(p.reconciledById),
          notes: p.notes,
          recordedBy: person(p.recordedById),
          allocations: own.map((a) => {
            const invoice = invoices.find((i) => i.id === a.invoiceId)!;
            return {
              id: a.id,
              amount: a.amount,
              allocatedAt: a.allocatedAt,
              allocatedBy: person(a.allocatedById),
              invoice: { id: invoice.id, number: invoice.number },
            };
          }),
          createdAt: p.createdAt,
          updatedAt: p.updatedAt,
        },
      ];
    });
  }

  private assertValid(problems: FieldProblem[]): void {
    if (problems.length > 0) throw validationFailed(problems);
  }

  /** Plain JSON for the audit log (dates become ISO strings). */
  private json<T>(value: T) {
    return JSON.parse(JSON.stringify(value)) as {
      readonly [key: string]: string | number | boolean | null;
    };
  }
}
