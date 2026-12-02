// Live agents, suppliers, carriers and transporters from /api/parties (Phase 4A, 2026-12-01).
// Customers have their own pages; a party can be both, and then appears in both lists.

import type { CustomerContact } from './customers';

export const PARTNERS_MANAGE = 'partners.manage';
export const PARTNERS_RESTORE = 'partners.restore';

export const PARTNER_ROLES = ['agent', 'supplier', 'carrier', 'transporter'] as const;
export type PartnerRole = (typeof PARTNER_ROLES)[number];

export const partnerRoleLabels: Record<PartnerRole, { label: string; hint: string }> = {
  agent: { label: 'Freight agent', hint: 'Overseas or regional partner agent' },
  supplier: { label: 'Supplier', hint: 'Service provider we pay, for example port handling' },
  carrier: { label: 'Carrier', hint: 'Shipping line or airline' },
  transporter: { label: 'Transporter', hint: 'Road haulage partner' },
};

export interface Partner {
  id: number;
  name: string;
  legalName: string | null;
  kraPin: string | null;
  email: string | null;
  phone: string | null;
  address: string | null;
  city: string | null;
  country: string | null;
  notes: string | null;
  archivedAt: string | null;
  deactivatedAt: string | null;
  createdAt: string;
  updatedAt: string;
  roles: string[];
}

export interface PartnerListItem extends Partner {
  primaryContact: CustomerContact | null;
}

export interface PartnerDetail extends Partner {
  contacts: CustomerContact[];
}

export interface PartnerPage {
  items: PartnerListItem[];
  total: number;
}

export const PAGE_SIZE = 25;

/** Which records a list shows. "current" is everyday use: neither deactivated nor archived. */
export const PARTNER_VIEWS = {
  current: 'Active partners',
  deactivated: 'Deactivated partners',
  archived: 'Archived partners',
  all: 'All, including archived',
} as const;
export type PartnerView = keyof typeof PARTNER_VIEWS;

export interface PartnerFilters {
  q: string;
  role: PartnerRole | '';
  view: PartnerView;
  page: number;
}

const single = (value: string | string[] | undefined) => (typeof value === 'string' ? value : '');

export function parsePartnerFilters(params: Record<string, string | string[] | undefined>): PartnerFilters {
  const role = single(params.role);
  const view = single(params.view);
  const page = Number(single(params.page));
  return {
    q: single(params.q).trim().slice(0, 100),
    role: (PARTNER_ROLES as readonly string[]).includes(role) ? (role as PartnerRole) : '',
    view: view in PARTNER_VIEWS ? (view as PartnerView) : 'current',
    page: Number.isSafeInteger(page) && page >= 1 ? page : 1,
  };
}

export function partnerPageQuery(filters: PartnerFilters): string {
  const query = new URLSearchParams();
  if (filters.q) query.set('q', filters.q);
  if (filters.role) query.set('role', filters.role);
  if (filters.view !== 'current') query.set('view', filters.view);
  if (filters.page > 1) query.set('page', String(filters.page));
  const text = query.toString();
  return text ? `?${text}` : '';
}

export function partnerApiQuery(filters: PartnerFilters): string {
  const archived = { current: 'exclude', deactivated: 'exclude', archived: 'only', all: 'include' }[filters.view];
  const deactivated = { current: 'exclude', deactivated: 'only', archived: 'include', all: 'include' }[filters.view];
  const query = new URLSearchParams({
    role: filters.role || 'partner',
    archived,
    deactivated,
    limit: String(PAGE_SIZE),
    offset: String((filters.page - 1) * PAGE_SIZE),
  });
  if (filters.q) query.set('q', filters.q);
  return query.toString();
}

export const partnerRoles = (partner: Pick<Partner, 'roles'>): PartnerRole[] =>
  PARTNER_ROLES.filter((role) => partner.roles.includes(role));

export const isPartner = (party: Pick<Partner, 'roles'>) => partnerRoles(party).length > 0;

export const partnerLocation = (partner: Pick<Partner, 'city' | 'country'>) =>
  [partner.city, partner.country].filter(Boolean).join(', ');

export type PartnerState = 'active' | 'deactivated' | 'archived';

export const partnerState = (partner: Pick<Partner, 'archivedAt' | 'deactivatedAt'>): PartnerState =>
  partner.archivedAt ? 'archived' : partner.deactivatedAt ? 'deactivated' : 'active';
