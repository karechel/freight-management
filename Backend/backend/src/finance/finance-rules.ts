// Pure finance rules (no database access), so they can be unit-tested. Phase 4B, decided by the
// repository owner on 2026-12-03: receivables (invoices, credit notes, cheque and bank-transfer
// payments, allocations) and disputes. Money is KES, exact decimal strings; arithmetic here uses
// whole cents as BigInt, never floating point.

import type { FieldProblem } from '../common/validation-exception.js';

export type StoredInvoiceStatus = 'draft' | 'issued' | 'cancelled';

/** What callers see. Everything after `issued` is derived from the balance and the due date. */
export type InvoiceState =
  'draft' | 'cancelled' | 'unpaid' | 'part_paid' | 'paid' | 'overdue';

export const INVOICE_STATES: readonly InvoiceState[] = [
  'draft',
  'cancelled',
  'unpaid',
  'part_paid',
  'paid',
  'overdue',
];

export type PaymentStatus = 'received' | 'cleared' | 'bounced' | 'cancelled';
export type PaymentMethod = 'cheque' | 'bank_transfer';
export type PaymentAction = 'clear' | 'bounce' | 'cancel' | 'reconcile';

const MONEY_TEXT = /^(-)?(\d+)(?:\.(\d{1,2}))?$/;

/** A decimal money string as whole cents. */
export function cents(value: string): bigint {
  const match = MONEY_TEXT.exec(value);
  if (!match) throw new Error(`Not a money amount: ${value}`);
  const [, sign, whole, fraction = ''] = match;
  const amount = BigInt(whole + fraction.padEnd(2, '0'));
  return sign ? -amount : amount;
}

/** Whole cents as a decimal money string with two places, e.g. 12345n → "123.45". */
export function money(value: bigint): string {
  const negative = value < 0n;
  const digits = (negative ? -value : value).toString().padStart(3, '0');
  return `${negative ? '-' : ''}${digits.slice(0, -2)}.${digits.slice(-2)}`;
}

/** Formats an amount for messages: "KES 1,234.50". */
export function kes(value: string): string {
  const [whole, fraction] = money(cents(value)).split('.');
  const negative = whole.startsWith('-');
  const digits = negative ? whole.slice(1) : whole;
  const grouped = digits.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `KES ${negative ? '-' : ''}${grouped}.${fraction}`;
}

/**
 * The state of an invoice on `today` (Nairobi calendar). An issued invoice is paid when nothing
 * is left to pay, overdue when its due date has passed with money still owed (whether or not part
 * was paid), part paid when some was paid or credited, and otherwise unpaid.
 */
export function invoiceState(
  invoice: {
    status: StoredInvoiceStatus;
    total: string | null;
    balance: string;
    dueDate: string | null;
  },
  today: string,
): InvoiceState {
  if (invoice.status !== 'issued') return invoice.status;
  const balance = cents(invoice.balance);
  if (balance <= 0n) return 'paid';
  if (invoice.dueDate !== null && invoice.dueDate < today) return 'overdue';
  if (invoice.total !== null && balance < cents(invoice.total)) {
    return 'part_paid';
  }
  return 'unpaid';
}

/** The calendar date `days` after `date` (both `YYYY-MM-DD`). */
export function addDays(date: string, days: number): string {
  const at = new Date(`${date}T00:00:00Z`);
  at.setUTCDate(at.getUTCDate() + days);
  return at.toISOString().slice(0, 10);
}

/** Due date from the customer's payment terms; no terms means due on the issue date. */
export function dueDateFor(issueDate: string, termsDays: number | null) {
  return addDays(issueDate, termsDays ?? 0);
}

/** Checks the dates chosen when an invoice is issued. */
export function issueDateProblems(
  dates: { issueDate: string; dueDate: string },
  today: string,
): FieldProblem[] {
  const problems: FieldProblem[] = [];
  if (dates.issueDate > today) {
    problems.push({
      field: 'issueDate',
      messages: ['The issue date cannot be in the future.'],
    });
  }
  if (dates.dueDate < dates.issueDate) {
    problems.push({
      field: 'dueDate',
      messages: ['The due date cannot be before the issue date.'],
    });
  }
  return problems;
}

/** Bounced and cancelled payments no longer count toward invoice balances. */
export function paymentCounts(status: PaymentStatus): boolean {
  return status === 'received' || status === 'cleared';
}

/**
 * Why a payment action is not allowed, or null. Only cheques are cleared or bounced (a bank
 * transfer is cleared when it is recorded); a reconciled payment matches the bank statement, so it
 * can no longer bounce or be cancelled.
 */
export function paymentActionProblem(
  payment: {
    status: PaymentStatus;
    method: PaymentMethod;
    reconciled: boolean;
  },
  action: PaymentAction,
): string | null {
  const { status, method, reconciled } = payment;
  if (status === 'bounced' || status === 'cancelled') {
    return `This payment is ${status}, so it can no longer change.`;
  }
  switch (action) {
    case 'clear':
      if (method !== 'cheque') {
        return 'Only cheques are cleared; a bank transfer is cleared when it is recorded.';
      }
      return status === 'received' ? null : 'This cheque has already cleared.';
    case 'bounce':
      if (method !== 'cheque') return 'Only a cheque can bounce.';
      return reconciled
        ? 'This cheque is reconciled with the bank statement, so it cannot be marked bounced.'
        : null;
    case 'cancel':
      return reconciled
        ? 'This payment is reconciled with the bank statement, so it cannot be cancelled.'
        : null;
    case 'reconcile':
      if (reconciled) return 'This payment is already reconciled.';
      return status === 'cleared'
        ? null
        : 'Only cleared payments can be reconciled. Mark the cheque cleared first.';
  }
}

export interface AllocationRequest {
  invoiceId: number;
  amount: string;
}

export interface AllocatableInvoice {
  id: number;
  number: string | null;
  customerId: number;
  status: StoredInvoiceStatus;
  balance: string;
}

/**
 * Checks allocations of one payment to invoices: each invoice listed once, issued, for the
 * payment's customer, and never more than its balance; the total never more than what is left of
 * the payment. `field` prefixes the problem fields (e.g. `allocations`).
 */
export function allocationProblems(
  requests: readonly AllocationRequest[],
  invoices: ReadonlyMap<number, AllocatableInvoice>,
  payment: { customerId: number; unallocated: string },
  field = 'allocations',
): FieldProblem[] {
  const problems: FieldProblem[] = [];
  const seen = new Set<number>();
  let total = 0n;
  requests.forEach((request, index) => {
    const at = (name: string) => `${field}.${index}.${name}`;
    const amount = cents(request.amount);
    total += amount;
    if (amount <= 0n) {
      problems.push({
        field: at('amount'),
        messages: ['Enter an amount above zero.'],
      });
    }
    if (seen.has(request.invoiceId)) {
      problems.push({
        field: at('invoiceId'),
        messages: ['List each invoice once.'],
      });
      return;
    }
    seen.add(request.invoiceId);
    const invoice = invoices.get(request.invoiceId);
    if (!invoice) {
      problems.push({
        field: at('invoiceId'),
        messages: ['Select an existing invoice.'],
      });
      return;
    }
    if (invoice.status !== 'issued') {
      problems.push({
        field: at('invoiceId'),
        messages: ['Only issued invoices can be paid.'],
      });
      return;
    }
    if (invoice.customerId !== payment.customerId) {
      problems.push({
        field: at('invoiceId'),
        messages: [`${invoice.number} is for another customer.`],
      });
      return;
    }
    if (amount > cents(invoice.balance)) {
      problems.push({
        field: at('amount'),
        messages: [
          cents(invoice.balance) <= 0n
            ? `${invoice.number} is already paid.`
            : `More than the ${kes(invoice.balance)} still owed on ${invoice.number}.`,
        ],
      });
    }
  });
  if (total > cents(payment.unallocated)) {
    problems.push({
      field,
      messages: [
        `The allocations add up to ${kes(money(total))}, more than the ${kes(payment.unallocated)} of this payment not yet allocated.`,
      ],
    });
  }
  return problems;
}

/** A credit note may not take an invoice below zero: credit at most its balance. */
export function creditNoteProblem(
  creditTotal: string,
  invoice: { number: string | null; balance: string },
): FieldProblem | null {
  if (cents(creditTotal) <= 0n) {
    return {
      field: 'lines',
      messages: ['The credit note total must be more than zero.'],
    };
  }
  if (cents(creditTotal) > cents(invoice.balance)) {
    return {
      field: 'lines',
      messages: [
        cents(invoice.balance) <= 0n
          ? `Nothing is owed on ${invoice.number}. To credit a paid invoice, remove its payment allocation first; the payment then becomes customer credit.`
          : `The credit note total (${kes(creditTotal)}) is more than the ${kes(invoice.balance)} still owed on ${invoice.number}.`,
      ],
    };
  }
  return null;
}

/** Labels for dispute categories, used in messages and the archive refusal. */
export const DISPUTE_CATEGORY_LABELS = {
  billing: 'billing',
  cargo_claim: 'cargo claim',
  customs_query: 'customs query',
  service: 'service',
  other: 'other',
} as const;

export type DisputeCategory = keyof typeof DISPUTE_CATEGORY_LABELS;
export const DISPUTE_CATEGORIES = Object.keys(
  DISPUTE_CATEGORY_LABELS,
) as DisputeCategory[];
