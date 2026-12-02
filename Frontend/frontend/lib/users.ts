// Live staff accounts from /api/users (Phase 4A, repository owner, 2026-12-01). Admin and
// management manage staff; only an administrator gives or removes the admin role or changes an
// administrator's account; nobody changes their own roles. The backend enforces all of it.

export const USERS_MANAGE = 'users.manage';

export type UserStatus = 'active' | 'invited' | 'disabled';
export type LinkPurpose = 'setup' | 'reset';

export interface StaffAccount {
  id: number;
  email: string;
  name: string | null;
  status: UserStatus;
  roles: string[];
  lastLoginAt: string | null;
  createdAt: string;
  updatedAt: string;
  pendingLink: { purpose: LinkPurpose; expiresAt: string } | null;
  lastLink: { purpose: LinkPurpose; createdAt: string; expired: boolean } | null;
}

export interface StaffRoleOption {
  code: string;
  name: string;
}

/** What the backend returns when it issues a link. The token is shown once and never stored. */
export interface IssuedLink {
  user: StaffAccount;
  invitation: { token: string; purpose: LinkPurpose; expiresAt: string };
}

export const userStatusMeta: Record<UserStatus, { label: string; tone: 'success' | 'info' | 'neutral' }> = {
  active: { label: 'Active', tone: 'success' },
  invited: { label: 'Invited', tone: 'info' },
  disabled: { label: 'Disabled', tone: 'neutral' },
};

export const roleSummaries: Record<string, string> = {
  admin: 'Everything, including settings, tax rates and restoring archived partners.',
  management: 'Oversight, approvals, customer status and staff accounts.',
  finance: 'Billing, credit limits and approvals, invoices and payments.',
  operations: 'Shipments, tracking, customs and partners.',
  sales: 'Customers, quotations and bookings.',
};

/**
 * The page a link opens. The token goes after "#", so the browser never sends it to any server
 * (it stays out of request logs); the page reads it and sends it to the API itself.
 */
export const setupLinkUrl = (origin: string, token: string) => `${origin}/account/setup#${token}`;

export const displayName = (user: Pick<StaffAccount, 'name' | 'email'>) => user.name ?? user.email;

/** Whether `actor` may edit `target` at all, mirroring the backend's rule for the UI. */
export function canChangeAccount(actor: { id: number; roles: string[] }, target: Pick<StaffAccount, 'roles'>) {
  return actor.roles.includes('admin') || !target.roles.includes('admin');
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export interface UserFormValues {
  name: string;
  email: string;
  roles: string[];
}

export type UserField = keyof UserFormValues;

export const userFieldLabels: Record<UserField, string> = {
  name: 'Full name',
  email: 'Email',
  roles: 'Roles',
};

export function validateUserForm(values: UserFormValues) {
  const errors: Partial<Record<UserField, string>> = {};
  const input = { name: values.name.trim(), email: values.email.trim().toLowerCase(), roles: values.roles };
  if (!input.name) errors.name = 'Enter the person’s name.';
  if (!EMAIL_PATTERN.test(input.email)) errors.email = 'Enter a valid email address.';
  if (input.roles.length === 0) errors.roles = 'Choose at least one role.';
  return { errors, input: Object.keys(errors).length === 0 ? input : undefined };
}

export const MIN_PASSWORD_LENGTH = 12;
