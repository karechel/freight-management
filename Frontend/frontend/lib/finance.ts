// Live invoices, credit notes, payments and disputes from /api/invoices, /api/payments and
// /api/disputes (Phase 4B, repository owner, 2026-12-03). Money is exact decimal text from the
// backend: it is displayed here, never added up; the backend calculates every total and balance.

import type { StatusMeta } from './labels';
import type { CreditCheckView, PartyRef } from './live-quotations';

export const INVOICES_VIEW = 'invoices.view';
export const INVOICES_MANAGE = 'invoices.manage';
export const PAYMENTS_VIEW = 'payments.view';
export const PAYMENTS_MANAGE = 'payments.manage';
export const DISPUTES_INVOICE_OPEN = 'disputes.invoice.open';
export const DISPUTES_SHIPMENT_OPEN = 'disputes.shipment.open';
export const DISPUTES_RESOLVE = 'disputes.resolve';

export type InvoiceState = 'draft' | 'cancelled' | 'unpaid' | 'part_paid' | 'paid' | 'overdue';

export const invoiceStateMeta: Record<InvoiceState, StatusMeta> = {
  draft: { label: 'Draft', tone: 'neutral' },
  cancelled: { label: 'Cancelled', tone: 'neutral' },
  unpaid: { label: 'Unpaid', tone: 'info' },
  part_paid: { label: 'Part paid', tone: 'progress' },
  paid: { label: 'Paid', tone: 'success' },
  overdue: { label: 'Overdue', tone: 'danger' },
};

export interface InvoiceFigures {
  subtotal: string;
  tax: string;
  total: string;
  credited: string;
  paid: string;
  /** Still owed on an issued invoice; "0.00" for drafts and cancelled drafts. */
  balance: string;
}

export interface InvoiceSummary extends InvoiceFigures {
  id: number;
  /** Given when issued; null for drafts. */
  number: string | null;
  status: 'draft' | 'issued' | 'cancelled';
  state: InvoiceState;
  shipment: { id: number; reference: string };
  customer: PartyRef;
  currency: 'KES';
  issueDate: string | null;
  dueDate: string | null;
  openDisputes: number;
  createdAt: string;
  updatedAt: string;
}

export interface InvoiceLine {
  id: number;
  chargeTypeId: number | null;
  description: string;
  quantity: string;
  unitPrice: string;
  taxCategory: string;
  taxRate: string;
  isDisbursement: boolean;
  amounts: { net: string; tax: string; total: string };
}

export interface CreditNoteView {
  id: number;
  number: string;
  reason: string;
  issueDate: string;
  subtotal: string;
  tax: string;
  total: string;
  issuedAt: string;
  issuedBy: PartyRef | null;
  lines: { id: number; description: string; quantity: string; unitPrice: string; taxRate: string; invoiceLineId: number | null }[];
}

export type PaymentMethod = 'cheque' | 'bank_transfer';
export type PaymentStatus = 'received' | 'cleared' | 'bounced' | 'cancelled';

export interface InvoiceAllocation {
  id: number;
  amount: string;
  /** False once the payment bounced or was cancelled. */
  counts: boolean;
  allocatedAt: string;
  allocatedBy: PartyRef | null;
  payment: { id: number; reference: string; method: PaymentMethod; status: PaymentStatus; receivedAt: string };
}

export interface InvoiceDetail extends InvoiceSummary {
  customerName: string | null;
  customerKraPin: string | null;
  customerTermsDays: number | null;
  customerArchived: boolean;
  notes: string | null;
  supplementary: boolean;
  otherInvoices: { id: number; number: string | null; status: string }[];
  booking: { reference: string; shipmentCount: number; quotation: { reference: string } | null } | null;
  etims: { status: string; reference: string | null };
  issuedAt: string | null;
  issuedBy: PartyRef | null;
  createdBy: PartyRef | null;
  cancelledAt: string | null;
  cancellationReason: string | null;
  lines: InvoiceLine[];
  creditNotes: CreditNoteView[];
  /** Present only with `payments.view`. */
  allocations?: InvoiceAllocation[];
  /** Present only with billing view. */
  creditChecks?: CreditCheckView[];
  disputes: DisputeView[];
}

export interface PaymentView {
  id: number;
  reference: string;
  customer: PartyRef;
  method: PaymentMethod;
  currency: 'KES';
  amount: string;
  allocated: string;
  unallocated: string;
  counts: boolean;
  receivedAt: string;
  externalReference: string | null;
  cheque: { number: string | null; bank: string | null; date: string | null } | null;
  status: PaymentStatus;
  clearedAt: string | null;
  bouncedAt: string | null;
  bounceReason: string | null;
  cancelledAt: string | null;
  cancellationReason: string | null;
  reconciledAt: string | null;
  reconciledBy: PartyRef | null;
  notes: string | null;
  recordedBy: PartyRef | null;
  allocations: { id: number; amount: string; allocatedAt: string; allocatedBy: PartyRef | null; invoice: { id: number; number: string | null } }[];
  createdAt: string;
  updatedAt: string;
}

export const paymentMethodLabels: Record<PaymentMethod, string> = {
  cheque: 'Cheque',
  bank_transfer: 'Bank transfer',
};

export const paymentStatusMeta: Record<PaymentStatus, StatusMeta> = {
  received: { label: 'Received, not cleared', tone: 'warning' },
  cleared: { label: 'Cleared', tone: 'success' },
  bounced: { label: 'Bounced', tone: 'danger' },
  cancelled: { label: 'Cancelled', tone: 'neutral' },
};

export const DISPUTE_CATEGORIES = ['billing', 'cargo_claim', 'customs_query', 'service', 'other'] as const;
export type DisputeCategory = (typeof DISPUTE_CATEGORIES)[number];

export const disputeCategoryLabels: Record<DisputeCategory, string> = {
  billing: 'Billing',
  cargo_claim: 'Cargo claim',
  customs_query: 'Customs query',
  service: 'Service',
  other: 'Other',
};

export interface DisputeView {
  id: number;
  status: 'open' | 'resolved';
  category: DisputeCategory;
  reason: string;
  subject:
    | { type: 'invoice'; id: number; number: string | null }
    | { type: 'shipment'; reference: string }
    | { type: 'expense'; id: number | null };
  party: PartyRef;
  openedBy: PartyRef | null;
  openedAt: string;
  resolvedBy: PartyRef | null;
  resolvedAt: string | null;
  resolution: string | null;
}

export const disputeStatusMeta: Record<DisputeView['status'], StatusMeta> = {
  open: { label: 'Open', tone: 'warning' },
  resolved: { label: 'Resolved', tone: 'success' },
};

export interface Page<T> {
  items: T[];
  total: number;
}

export const PAGE_SIZE = 25;

export const invoiceHref = (id: number) => `/finance/invoices/${id}`;
export const paymentHref = (id: number) => `/finance/payments/${id}`;
/** How an invoice is named before it has a number. */
export const invoiceLabel = (invoice: { id: number; number: string | null }) => invoice.number ?? `Draft ${invoice.id}`;

const single = (value: string | string[] | undefined) => (typeof value === 'string' ? value : '');
const pageOf = (value: string | string[] | undefined) => {
  const page = Number(single(value));
  return Number.isSafeInteger(page) && page >= 1 ? page : 1;
};

export const INVOICE_STATE_FILTERS = {
  '': 'All invoices',
  outstanding: 'Outstanding (unpaid, part paid or overdue)',
  overdue: 'Overdue',
  draft: 'Drafts',
  paid: 'Paid',
  cancelled: 'Cancelled drafts',
} as const;
export type InvoiceStateFilter = keyof typeof INVOICE_STATE_FILTERS;

export interface InvoiceFilters {
  q: string;
  state: InvoiceStateFilter;
  page: number;
}

export function parseInvoiceFilters(params: Record<string, string | string[] | undefined>): InvoiceFilters {
  const state = single(params.state);
  return {
    q: single(params.q).trim().slice(0, 100),
    state: state in INVOICE_STATE_FILTERS ? (state as InvoiceStateFilter) : '',
    page: pageOf(params.page),
  };
}

export function invoicePageQuery(filters: InvoiceFilters): string {
  const query = new URLSearchParams();
  if (filters.q) query.set('q', filters.q);
  if (filters.state) query.set('state', filters.state);
  if (filters.page > 1) query.set('page', String(filters.page));
  const text = query.toString();
  return text ? `?${text}` : '';
}

export function invoiceApiQuery(filters: InvoiceFilters): string {
  const query = new URLSearchParams({ limit: String(PAGE_SIZE), offset: String((filters.page - 1) * PAGE_SIZE) });
  if (filters.q) query.set('q', filters.q);
  if (filters.state) query.set('state', filters.state);
  return query.toString();
}

export const PAYMENT_FILTERS = {
  '': 'All payments',
  unallocated: 'With money not yet allocated',
  unreconciled: 'Cleared, not reconciled',
  received: 'Cheques not yet cleared',
  bounced: 'Bounced',
  cancelled: 'Cancelled',
} as const;
export type PaymentFilter = keyof typeof PAYMENT_FILTERS;

export interface PaymentFilters {
  q: string;
  show: PaymentFilter;
  page: number;
}

export function parsePaymentFilters(params: Record<string, string | string[] | undefined>): PaymentFilters {
  const show = single(params.show);
  return {
    q: single(params.q).trim().slice(0, 100),
    show: show in PAYMENT_FILTERS ? (show as PaymentFilter) : '',
    page: pageOf(params.page),
  };
}

export function paymentPageQuery(filters: PaymentFilters): string {
  const query = new URLSearchParams();
  if (filters.q) query.set('q', filters.q);
  if (filters.show) query.set('show', filters.show);
  if (filters.page > 1) query.set('page', String(filters.page));
  const text = query.toString();
  return text ? `?${text}` : '';
}

export function paymentApiQuery(filters: PaymentFilters): string {
  const query = new URLSearchParams({ limit: String(PAGE_SIZE), offset: String((filters.page - 1) * PAGE_SIZE) });
  if (filters.q) query.set('q', filters.q);
  if (filters.show === 'unallocated') query.set('unallocated', 'yes');
  if (filters.show === 'unreconciled') query.set('reconciled', 'no');
  if (filters.show === 'received' || filters.show === 'bounced' || filters.show === 'cancelled') {
    query.set('status', filters.show);
  }
  return query.toString();
}

export interface DisputeFilters {
  status: 'open' | 'resolved' | '';
  subject: 'invoice' | 'shipment' | '';
  page: number;
}

export function parseDisputeFilters(params: Record<string, string | string[] | undefined>): DisputeFilters {
  const status = single(params.status);
  const subject = single(params.subject);
  return {
    // Open disputes first by default: they need action.
    status: status === 'resolved' || status === 'all' ? (status === 'all' ? '' : 'resolved') : 'open',
    subject: subject === 'invoice' || subject === 'shipment' ? subject : '',
    page: pageOf(params.page),
  };
}

export function disputePageQuery(filters: DisputeFilters): string {
  const query = new URLSearchParams();
  if (filters.status !== 'open') query.set('status', filters.status || 'all');
  if (filters.subject) query.set('subject', filters.subject);
  if (filters.page > 1) query.set('page', String(filters.page));
  const text = query.toString();
  return text ? `?${text}` : '';
}

export function disputeApiQuery(filters: DisputeFilters): string {
  const query = new URLSearchParams({ limit: String(PAGE_SIZE), offset: String((filters.page - 1) * PAGE_SIZE) });
  if (filters.status) query.set('status', filters.status);
  if (filters.subject) query.set('subject', filters.subject);
  return query.toString();
}

/** Today's calendar date in Nairobi, as YYYY-MM-DD. */
export const nairobiToday = () =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Nairobi', year: 'numeric', month: '2-digit', day: '2-digit' }).format(
    new Date(),
  );

/** The calendar date `days` after `date` (YYYY-MM-DD), for the suggested due date. */
export function addDays(date: string, days: number): string {
  const at = new Date(`${date}T00:00:00Z`);
  at.setUTCDate(at.getUTCDate() + days);
  return at.toISOString().slice(0, 10);
}

const MONEY_TEXT = /^\d{1,12}(\.\d{1,2})?$/;
const QUANTITY_TEXT = /^\d{1,9}(\.\d{1,3})?$/;
const RATE_TEXT = /^\d{1,3}(\.\d{1,2})?$/;

export interface LineInput {
  key: string;
  chargeTypeId: string;
  description: string;
  quantity: string;
  unitPrice: string;
  taxRate: string;
}

/** Field errors for invoice or credit note lines, keyed `lines.N.field` like the backend's. */
export function lineErrors(lines: LineInput[]): Record<string, string> {
  const errors: Record<string, string> = {};
  lines.forEach((line, index) => {
    const at = (field: string) => `lines.${index}.${field}`;
    if (!line.description.trim()) errors[at('description')] = 'Enter a description.';
    if (!QUANTITY_TEXT.test(line.quantity.trim()) || Number(line.quantity) <= 0) {
      errors[at('quantity')] = 'Enter a quantity above 0, with up to 3 decimal places.';
    }
    if (!MONEY_TEXT.test(line.unitPrice.trim())) {
      errors[at('unitPrice')] = 'Enter an amount with up to 2 decimal places, without commas.';
    }
    if (!RATE_TEXT.test(line.taxRate.trim()) || Number(line.taxRate) > 100) {
      errors[at('taxRate')] = 'Enter a rate between 0 and 100, such as 16.';
    }
  });
  return errors;
}

export const isMoneyText = (value: string) => MONEY_TEXT.test(value.trim()) && /[1-9]/.test(value);

/** Trailing zeros removed for editing: "1.000" → "1", "16.00" → "16". */
export const trimDecimal = (value: string) => (value.includes('.') ? value.replace(/\.?0+$/, '') : value);

/** Short Nairobi date from a YYYY-MM-DD calendar date, without shifting the day. */
export function formatCalendarDate(date: string): string {
  return new Intl.DateTimeFormat('en-KE', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(
    new Date(`${date}T00:00:00Z`),
  );
}
