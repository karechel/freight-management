/** Fits the `Money` column, Numeric(14, 2). Negative amounts never match. */
export const MONEY_PATTERN = /^\d{1,12}(\.\d{1,2})?$/;

export const PHONE_PATTERN = /^\+?[0-9(][0-9 ()-]{5,18}[0-9]$/;

/** The exact two-decimal text the database returns, so "1250.5" and "1250.50" compare as equal. */
export function normalizeMoney(value: string): string {
  const [whole, fraction = ''] = value.split('.');
  return `${whole.replace(/^0+(?=\d)/, '')}.${fraction.padEnd(2, '0')}`;
}

/** Makes user input match literally inside an ILIKE pattern, then matches it anywhere in the text. */
export function containsPattern(term: string): string {
  return `%${term.replace(/[\\%_]/g, (character) => `\\${character}`)}%`;
}

/** Why a customer cannot receive new quotations or bookings, or null when they can. */
export type NewWorkBlock = 'archived' | 'on_hold' | 'closed';

/**
 * Archived, on-hold and closed customers cannot receive new quotations or bookings (repository
 * owner, 2026-11-26). Existing records stay readable; only the account status or archive changes.
 */
export function newWorkBlock(party: {
  archivedAt: Date | null;
  accountStatus: 'active' | 'on_hold' | 'closed';
}): NewWorkBlock | null {
  if (party.archivedAt !== null) return 'archived';
  if (party.accountStatus === 'on_hold') return 'on_hold';
  if (party.accountStatus === 'closed') return 'closed';
  return null;
}

export const NEW_WORK_BLOCK_MESSAGES: Record<NewWorkBlock, string> = {
  archived:
    'This customer is archived. Restore the customer before creating new work for them.',
  on_hold:
    'This customer is on hold, so new quotations and bookings are blocked. Management or an administrator must make the account active first.',
  closed:
    "This customer's account is closed, so new quotations and bookings are blocked. Management or an administrator must make the account active first.",
};

/** Open work found for a customer, by reference. */
export interface OpenWork {
  shipments: string[];
  bookings: string[];
  quotations: string[];
  /** Accepted quotations without a booking (repository owner, 2026-11-27, §17 question 18). */
  acceptedQuotations: string[];
  /** Issued invoices with a balance still to pay (Phase 4A, 2026-12-01). */
  unpaidInvoices?: string[];
  /** Open disputes with this party (Phase 4B, 2026-12-03), e.g. "INV-2612-0001 (billing)". */
  openDisputes?: string[];
}

/**
 * Work and money still outstanding for an agent, supplier, carrier or transporter (Phase 4A,
 * repository owner, 2026-12-01). Each list names the records by reference (or a short label).
 */
export interface PartnerOpenWork {
  /** Undelivered shipments naming the partner as carrier or agent. */
  partnerShipments: string[];
  /** Pending or confirmed bookings naming the partner as carrier or agent. */
  partnerBookings: string[];
  /** Open (draft or sent, still valid) or accepted-but-unbooked quotations naming the agent. */
  partnerQuotations: string[];
  /** Planned or dispatched transport jobs given to the transporter. */
  transportJobs: string[];
  /** Supplier expenses not yet paid (pending approval or approved). */
  unpaidExpenses: string[];
}

export type ArchiveCheck = OpenWork & Partial<PartnerOpenWork>;

/** Shows at most this many references per kind in the archive refusal. */
const LISTED = 5;

const CUSTOMER_MESSAGE =
  'This customer has open work, so they cannot be archived yet. Deliver the shipments, complete or cancel the bookings, decline or let the open quotations expire, and convert or decline the accepted quotations first.';

const GENERAL_MESSAGE =
  'This record has open work, unpaid amounts or open disputes, so it cannot be archived yet. Resolve the records listed below first: deliver or reassign the shipments, complete or cancel the bookings and transport jobs, close the quotations, settle the unpaid invoices and supplier expenses, and resolve the open disputes. To stop it being chosen for new work meanwhile, deactivate it instead.';

/**
 * Archiving is refused while a party has open work (repository owner, 2026-11-26) or, since
 * Phase 4A (2026-12-01), outstanding money: unpaid issued invoices, and for partners unpaid
 * supplier expenses; since Phase 4B (2026-12-03), also open disputes with the party. Returns the
 * refusal, naming the records, or null when the party can be archived.
 */
export function archiveBlockers(open: ArchiveCheck): {
  message: string;
  details: { field: string; messages: string[] }[];
} | null {
  const customerKinds = [
    ['shipments', 'undelivered shipment', open.shipments],
    ['bookings', 'pending or confirmed booking', open.bookings],
    ['quotations', 'open quotation', open.quotations],
    [
      'acceptedQuotations',
      'accepted quotation not yet booked',
      open.acceptedQuotations,
    ],
  ] as const;
  // [field, label, references]; "{s}" marks where the plural "s" goes.
  const otherKinds = [
    ['unpaidInvoices', 'unpaid invoice{s}', open.unpaidInvoices ?? []],
    [
      'partnerShipments',
      'undelivered shipment{s} naming it as carrier or agent',
      open.partnerShipments ?? [],
    ],
    [
      'partnerBookings',
      'pending or confirmed booking{s} naming it as carrier or agent',
      open.partnerBookings ?? [],
    ],
    [
      'partnerQuotations',
      'open or unbooked quotation{s} naming it as agent',
      open.partnerQuotations ?? [],
    ],
    [
      'transportJobs',
      'planned or dispatched transport job{s}',
      open.transportJobs ?? [],
    ],
    ['unpaidExpenses', 'unpaid supplier expense{s}', open.unpaidExpenses ?? []],
    ['openDisputes', 'open dispute{s}', open.openDisputes ?? []],
  ] as const;
  const describe = ([field, label, references]: readonly [
    string,
    string,
    readonly string[],
  ]) => {
    const listed = references.slice(0, LISTED).join(', ');
    const more =
      references.length > LISTED
        ? ` and ${references.length - LISTED} more`
        : '';
    const plural = references.length === 1 ? '' : 's';
    const text = label.includes('{s}')
      ? label.replace('{s}', plural)
      : `${label}${plural}`;
    return {
      field,
      messages: [`${references.length} ${text}: ${listed}${more}.`],
    };
  };
  const customerDetails = customerKinds
    .filter(([, , references]) => references.length > 0)
    .map(describe);
  const otherDetails = otherKinds
    .filter(([, , references]) => references.length > 0)
    .map(describe);
  if (customerDetails.length + otherDetails.length === 0) return null;
  return {
    message: otherDetails.length === 0 ? CUSTOMER_MESSAGE : GENERAL_MESSAGE,
    details: [...customerDetails, ...otherDetails],
  };
}

/** Agents, suppliers, carriers and transporters: the parties managed as partners. */
export const PARTNER_ROLES = [
  'agent',
  'supplier',
  'carrier',
  'transporter',
] as const;
export type PartnerRole = (typeof PARTNER_ROLES)[number];

export const isPartnerRole = (role: string): role is PartnerRole =>
  (PARTNER_ROLES as readonly string[]).includes(role);

/** Which management permissions a party with these roles needs: customers, partners or both. */
export function requiredManagePermissions(
  roles: readonly string[],
  codes: { customer: string; partner: string },
): string[] {
  const needed: string[] = [];
  if (roles.includes('customer')) needed.push(codes.customer);
  if (roles.some(isPartnerRole)) needed.push(codes.partner);
  return needed;
}

/** Why a partner cannot be chosen for new work, or null when it can. */
export type PartnerBlock = 'archived' | 'deactivated';

export function partnerBlock(party: {
  archivedAt: Date | null;
  deactivatedAt: Date | null;
}): PartnerBlock | null {
  if (party.archivedAt !== null) return 'archived';
  if (party.deactivatedAt !== null) return 'deactivated';
  return null;
}
