# Frontend ↔ backend API contracts (proposed)

Status: **mostly a proposal for future backend work.** Only the endpoints under "Implemented" exist.
Conventions (routes under `/api`, error format, money and dates): root `docs/backend-implementation-plan.md` §2.

The frontend reads data only through `lib/data/index.ts`. Each function currently
returns demo data from `lib/data/demo-data.ts` tagged `source: 'demo'`, which makes
every page show a "Demonstration data" banner. To connect a real endpoint, replace the
function body with a call through `lib/api/client.ts` (`apiGet`) and return
`source: 'live'`. Response shapes should match the types in `lib/types.ts`.

## Implemented (Phase 0, covered by the backend's end-to-end tests)

All routes need `Authorization: Bearer <token>` unless marked public. The browser never handles the token:
it stays in an HttpOnly cookie, and client components call `/api/backend/<path>` (`lib/api/browser.ts`), a
same-origin route that adds it.

Errors always have this shape: `{ statusCode, error, message, details: [{ field, messages }] }`.

| Method | Path | Permission | Request | Response |
|---|---|---|---|---|
| GET | `/health` | Public | | `{ status, message }` |
| POST | `/api/auth/login` | Public | `{ email, password }` | `{ accessToken, expiresIn, user }`; 401 if wrong; 429 after 10 failures in 15 minutes |
| GET | `/api/auth/me` | Signed in | | `{ id, email, name, roles, permissions }` |
| GET | `/api/reference-formats` | Signed in | | `[{ documentType, template, resetPolicy, ... }]` |
| PATCH | `/api/reference-formats/:documentType` | `settings.references.manage` | `{ template, resetPolicy }` | The saved format; 400 with `details` if invalid |
| POST | `/api/reference-formats/preview` | `settings.references.manage` | `{ documentType, template, resetPolicy, mode? }` | `{ reference }`; takes no number |

Same-origin routes in this app: `POST /api/auth/login` (sets the cookie, returns `{ user }`), `POST /api/auth/logout`, `/api/backend/<path>` (forwards to the backend's `/api/<path>`).

The old unauthenticated `GET /` has been removed.

## Implemented (Phase 1: customers, covered by the backend's end-to-end tests)

Pages read these on the server with `lib/api/server.ts` and change them through `lib/api/browser.ts`.

| Method | Path | Permission | Request | Response |
|---|---|---|---|---|
| GET | `/api/parties` | `parties.view` | Query: `role`, `q`, `status`, `archived` (`exclude`, `only` or `include`; default `exclude`), `limit`, `offset` | `{ items, total }`. Each item also has `primaryContact` |
| GET | `/api/parties/:id` | `parties.view` | | The party with `contacts`, primary first. 404 if unknown or not a valid id |
| POST | `/api/parties` | `parties.manage` | `{ name, roles[], ...details }`. Terms and limit also need `parties.billing.manage`; `accountStatus` also needs `parties.status.manage` | 201 with the party |
| PATCH | `/api/parties/:id` | Details: `parties.manage`. Terms and limit: `parties.billing.manage`. `accountStatus`: `parties.status.manage` | Any fields; blank or `null` clears an optional one | The party. 403 if any field sent is not allowed, and nothing is saved. 409 if archived |
| POST | `/api/parties/:id/archive`, `/restore` | `parties.manage` | | The party. 409 if already in that state. Archiving also returns 409 while the customer has open work: undelivered shipments, pending or confirmed bookings, or open (draft or sent, still valid) quotations, and (since 2026-11-27) accepted quotations without a booking. `details` names them per kind (`shipments`, `bookings`, `quotations`, `acceptedQuotations`; up to 5 references each) (2026-11-26) |
| POST | `/api/parties/:id/contacts` | `parties.manage` | `{ name, title?, email?, phone?, isPrimary? }` | 201 with the contact. A party's first contact is always primary |
| PATCH | `/api/parties/:id/contacts/:contactId` | `parties.manage` | Any contact fields | The contact. 400 if it would leave the party with no primary contact |
| DELETE | `/api/parties/:id/contacts/:contactId` | `parties.manage` | | 204. If it was primary, the longest-standing remaining contact takes over |

**Party fields:** `id`, `name`, `legalName`, `kraPin`, `email`, `phone`, `address`, `city`, `country`, `notes`, `accountStatus`, `archivedAt`, `createdAt`, `updatedAt`, `roles[]`, `shipments: { active, total }`, `quotations: { open, total }`. Open quotations are draft or sent quotations whose valid-until date has not passed on the Nairobi calendar (expired ones were counted as open until 2026-11-20, LOG-20261120-1501-phase2-batch1).

**`billing`** appears only for callers with `parties.billing.view`: `{ paymentTermsDays, creditLimit, account: { invoiced, credited, paid, outstanding, overdue, overdueInvoices, availableCredit } }`. Amounts are exact decimal strings calculated in SQL. They count issued invoices and issued credit notes; bounced and cancelled payments do not count. `availableCredit` is `null` with no limit, and negative when the customer is over it.

**Rules:**
- `name` is required.
- `kraPin` has no fixed format for now: up to 20 characters, unique, stored in upper case. A duplicate returns 409 with `details` on `kraPin`.
- `paymentTermsDays` is a whole number from 0 to 365.
- `creditLimit` is a decimal string of zero or more with up to two decimal places.
- `accountStatus` is `active`, `on_hold` or `closed`. Only management and admin can change it.
- An archived party cannot be changed until it is restored. Parties are never deleted.

**Phase 4A changes (2026-12-01, on `feature/users-partners-phase4a`):**
- **Permissions by kind of party.** Creating, editing (details), archiving and changing contacts need `parties.manage` for a customer and `partners.manage` (operations, admin) for an agent, supplier, carrier or transporter; a party that is both needs both. The service checks this, so these routes no longer carry a fixed permission. Restoring a customer still needs `parties.manage`; restoring a partner needs `partners.restore` (admin only).
- **Customer-only fields.** `paymentTermsDays`, `creditLimit` and `accountStatus` on a party without the `customer` role return 400 with `details` on those fields.
- **`GET /api/parties`** also takes `role=partner` (any of agent, supplier, carrier, transporter) and `deactivated` (`exclude`, `only` or `include`; default `include`, so existing callers are unchanged). Forms that choose a partner for new work send `deactivated=exclude`.
- **Party fields** gain `deactivatedAt`.
- **`POST /api/parties/:id/deactivate`, `/reactivate`** (`partners.manage`): partners only (409 for a customer-only party); allowed with ongoing work; 409 if archived or already in that state. A deactivated or archived partner chosen for a new quotation, booking or shipment returns 409 naming the field (`agentId`, `carrierId`). Links kept from existing work (a booking's carrier on its shipment, an unchanged agent on an edited quotation) are not re-checked.
- **Archiving** also returns 409 for unpaid issued invoices (`unpaidInvoices`, any party) and, for partners: `partnerShipments` (undelivered, as carrier or agent), `partnerBookings` (pending or confirmed), `partnerQuotations` (open, or accepted without a booking, as agent), `transportJobs` (planned or dispatched) and `unpaidExpenses` (supplier expenses not paid). Disputes are not recorded in the system yet, so they cannot be checked.

## Implemented (Phase 4A: staff accounts and setup links, covered by the backend's end-to-end tests)

All `/api/users` routes need `users.manage` (admin and management). Only an administrator gives or removes the `admin` role or changes an administrator's account (403); nobody changes their own roles or disables themselves (403); the last active administrator cannot be disabled or lose the role (409).

| Method | Path | Request | Response |
|---|---|---|---|
| GET | `/api/users` | Query: `status` (`active`, `invited`, `disabled`) | `{ items, total }` |
| GET | `/api/users/roles` | | `[{ code, name }]`: admin, management, finance, operations, sales |
| GET | `/api/users/:id` | | The account. 404 if unknown |
| POST | `/api/users` | `{ email, name, roles[] }` | 201: `{ user, invitation: { token, purpose: 'setup', expiresAt } }`. The account is `invited`. 409 with `details` on `email` if taken |
| PATCH | `/api/users/:id` | Any of `email`, `name`, `roles[]` | The account |
| POST | `/api/users/:id/invitation` | | `{ user, invitation }`: a new setup link for an invited account; earlier links stop working. 409 otherwise |
| POST | `/api/users/:id/password-reset` | | `{ user, invitation }` with `purpose: 'reset'`, for an active account. 409 otherwise |
| POST | `/api/users/:id/disable`, `/enable` | | The account. Disabling takes effect on the next request and cancels open links. Enabling returns to `active` with a password, otherwise `invited` |
| GET | `/api/auth/links/:token` | Public | `{ email, name, purpose, expiresAt }`. 404 unknown, 409 used, replaced or wrong account state, 410 expired |
| POST | `/api/auth/links/:token` | Public. `{ password }` (12–200 characters) | `{ email }`. Sets the password, makes the account `active`, uses up the link and cancels the others. Roles never change |

**Account fields:** `id`, `email`, `name`, `status`, `roles[]`, `lastLoginAt`, `createdAt`, `updatedAt`, `pendingLink: { purpose, expiresAt } | null`, `lastLink: { purpose, createdAt, expired } | null`. Never the password hash or a token.

**Links:** 32 random bytes (`crypto.randomBytes`, base64url, 43 characters), shown once in the response; only a SHA-256 hash is stored (`UserInvitation`). They expire after 24 hours. The frontend builds `/account/setup#<token>`; the token after `#` is never sent to a server by the browser.

## Implemented (Phase 4B: invoices, credit notes, payments and disputes, covered by the backend's end-to-end tests)

Money is exact decimal text ("1160.00"), KES only. Invoices and payments are addressed by id (a draft has no number until issued). Live pages: `/finance`, `/finance/invoices/[id]`, `/finance/payments`, `/finance/payments/new`, `/finance/payments/[id]`, `/finance/disputes`; the live shipment page shows the shipment's invoices and disputes.

| Method | Path | Permission | Request | Response |
|---|---|---|---|---|
| GET | `/api/invoices` | `invoices.view` | Query: `state` (`draft`, `cancelled`, `unpaid`, `part_paid`, `paid`, `overdue`, or `outstanding` = unpaid, part paid or overdue), `customerId`, `shipment` (reference), `q`, `limit`, `offset` | `{ items, total }`, newest first |
| GET | `/api/invoices/:id` | `invoices.view` | | Detail (below). 404 if unknown |
| POST | `/api/invoices` | `invoices.manage` | `{ shipmentReference, notes? }` | 201: a draft. The first invoice of a shipment copies the accepted quotation's lines; later ones (supplementary) start empty. 409 for an archived customer |
| PATCH | `/api/invoices/:id` | `invoices.manage` | `{ lines?, notes? }`; lines replace all: `{ chargeTypeId?, description, quantity, unitPrice, taxCategory?, taxRate, isDisbursement? }` | The invoice. 409 unless draft |
| POST | `/api/invoices/:id/issue` | `invoices.manage` | `{ issueDate?, dueDate?, creditDecision?: { decision: 'proceed' \| 'blocked', reason } }` | The issued invoice (number, frozen customer name, KRA PIN, totals). Defaults: today; due date = issue date + payment terms. 409 credit warning with `details[0]` `{ field: 'creditDecision', exposure, creditLimit, attemptedAmount, canOverride }`; after `blocked`, 409 with `decision: 'blocked'` and the invoice stays a draft. 403 to proceed without `credit.override` |
| POST | `/api/invoices/:id/cancel` | `invoices.manage` | `{ reason }` | Drafts only; 409 for an issued invoice |
| POST | `/api/invoices/:id/credit-notes` | `invoices.manage` | `{ reason, issueDate?, lines: [{ description, quantity, unitPrice, taxCategory?, taxRate, invoiceLineId? }] }` | 201: the invoice. The note is issued at once with a `CN-…` number; total at most the balance (400 otherwise) |
| GET | `/api/payments` | `payments.view` | Query: `customerId`, `status`, `method`, `unallocated=yes`, `reconciled=no`, `q` | `{ items, total }` |
| GET | `/api/payments/:id` | `payments.view` | | The payment with allocations |
| POST | `/api/payments` | `payments.manage` | `{ customerId, method: 'cheque' \| 'bank_transfer', amount, receivedAt, externalReference?, chequeNumber?, chequeBank?, chequeDate?, notes?, allocations?: [{ invoiceId, amount }] }` | 201 with a `RCT-…` reference. Bank transfers need `externalReference` (409 if already recorded) and are `cleared`; cheques need number and bank and start `received` |
| POST | `/api/payments/:id/allocations` | `payments.manage` | `{ allocations: [{ invoiceId, amount }] }` | The payment. 400 with `allocations.N.*` details: invoice not issued, another customer's, over its balance, or over what is left of the payment |
| POST | `/api/payments/:id/allocations/:allocationId/remove` | `payments.manage` | `{ reason }` | The payment; the amount becomes customer credit |
| POST | `/api/payments/:id/clear`, `/bounce`, `/cancel`, `/reconcile` | `payments.manage` | `clear`: `{ clearedAt? }`; `bounce`: `{ reason, bouncedAt? }`; `cancel`: `{ reason }` | The payment. Cheques only for clear and bounce; reconciled payments cannot bounce or be cancelled; bounced and cancelled ones never change (409) |
| GET | `/api/disputes` | `invoices.view` and/or `shipments.view` (each shows its own kind) | Query: `status` (`open`, `resolved`), `subject` (`invoice`, `shipment`), `partyId`, `invoiceId`, `shipment` | `{ items, total }`, open first. 403 with neither permission |
| GET | `/api/disputes/:id` | As above | | The dispute |
| POST | `/api/disputes` | `disputes.invoice.open` (finance, admin) or `disputes.shipment.open` (operations, admin) | `{ invoiceId }` or `{ shipmentReference }`, plus `{ partyId?, category?, reason }`. Categories: `billing`, `cargo_claim`, `customs_query`, `service`, `other` (default `billing` for invoices, required for shipments) | 201. Invoice disputes are with the customer and need an issued invoice; shipment disputes with its customer, carrier or agent. 409 for an archived party |
| POST | `/api/disputes/:id/resolve` | `disputes.resolve` (finance, management, admin) | `{ resolution }` | The dispute. 409 if already resolved |

**Invoice list fields:** `id`, `number`, `status` (stored), `state` (derived), `shipment`, `customer`, `issueDate`, `dueDate`, `subtotal`, `tax`, `total`, `credited`, `paid`, `balance`, `openDisputes`. **Detail adds:** `customerName`, `customerKraPin` (as issued), `customerTermsDays`, `notes`, `supplementary`, `otherInvoices`, `booking { reference, shipmentCount, quotation }`, `etims`, `lines` (with `amounts`), `creditNotes`, `allocations` (only with `payments.view`), `creditChecks` (only with `parties.billing.view`), `disputes`.

**Archiving (Phase 4A rule, completed):** `POST /api/parties/:id/archive` is also refused while the party has an open dispute, listed under `openDisputes`, e.g. `1 open dispute: INV-2612-0001 (billing).`

## Implemented (Phase 2: quotations and bookings, covered by the backend's end-to-end tests)

Pages read these on the server with `lib/api/server.ts` and change them through `lib/api/browser.ts`. Types: `lib/live-quotations.ts`.
Quotations and bookings are addressed by their reference (for example `/api/quotations/QT-2611-0001`). Reference formats never contain `/` or spaces, so they are safe in URLs.

| Method | Path | Permission | Request | Response |
|---|---|---|---|---|
| GET | `/api/charge-types` | Signed in | | Active charge types: `[{ id, code, name, category, defaultTaxCategory, defaultTaxRate, isDisbursement, isActive }]` |
| GET | `/api/charge-types/tax-settings` | `settings.tax.manage` (admin) | | Every charge type, active or not, same shape (2026-11-26) |
| PATCH | `/api/charge-types/:id/tax` | `settings.tax.manage` (admin) | `{ defaultTaxCategory?, defaultTaxRate? }` (at least one; rate 0–100, up to 2 decimals) | The charge type. 409 if nothing changes. Audited (`tax_update`). Saved quotation lines keep their own values. The defaults are provisional until the accountant reviews them (2026-11-26) |
| GET | `/api/quotations` | `quotations.view` | Query: `status` (`draft`, `sent`, `accepted`, `declined`, `expired`), `customerId`, `agentId`, `q`, `limit`, `offset` | `{ items, total }`, newest issue date first. Items have no `lines` |
| GET | `/api/quotations/:reference` | `quotations.view` | | The quotation with `lines`. 404 if unknown |
| POST | `/api/quotations` | `quotations.manage` | `{ customerId, agentId?, mode, direction, origin, destination, cargoSummary, issueDate, validUntil, lines[], incoterm?, packages?, grossWeightKg?, volumeCbm?, terms?, internalNote?, duplicatedFrom? }` | 201 with the quotation, status `draft`. `duplicatedFrom` (a reference) records a copy |
| PATCH | `/api/quotations/:reference` | `quotations.manage` | Any header fields, including `customerId`; `lines` replaces every line | The quotation. 409 unless it is `draft` or `sent`, not expired and not booked |
| POST | `/api/quotations/:reference/status` | `quotations.manage` | `{ status: 'sent', sentAt, sentTo }` or `{ status: 'accepted' \| 'declined', decidedAt }`, plus `note?` | The quotation. 409 for a transition that is not allowed |
| POST | `/api/quotations/:reference/convert` | `quotations.manage` (proceeding past a credit limit also needs `credit.override`) | `{ carrierId?, carrierBookingNumber?, plannedEtd?, plannedEta?, creditDecision? }` | 201 with the booking. 409 if not accepted, already converted, or over the credit limit (see below) |
| GET | `/api/bookings` | `quotations.view` | Query: `status`, `customerId`, `creditApproval=awaiting`, `q`, `limit`, `offset` | `{ items, total }`, newest first |
| GET | `/api/bookings/:reference` | `quotations.view` | | The booking. `creditChecks` only for callers with `parties.billing.view` |
| POST | `/api/bookings` | `quotations.manage` | `{ customerId, agentId?, mode, direction, origin, destination, cargoSummary, carrierId?, carrierBookingNumber?, plannedEtd?, plannedEta?, estimatedValue?, creditDecision? }` | 201 with the booking (no quotation). Used by the New booking page (`/bookings/new`, added 2026-11-20) |
| POST | `/api/bookings/:reference/confirm` | `quotations.manage` | | The booking. Pending only (409 otherwise) |
| POST | `/api/bookings/:reference/credit-approval` | `credit.override` and `quotations.view` (not `quotations.manage`) | `{ decision: 'approve' \| 'reject', reason }` | The booking. 409 unless it is pending and awaiting credit approval; a decision is final. `reject` also cancels the booking. Since 2026-11-27, `approve` answers 409 (`details` field `customerId`) when the booking's customer is on hold or closed; `reject` stays possible |
| POST | `/api/bookings/:reference/cancel` | `quotations.manage` | `{ reason }` | The booking. Pending or confirmed only |

**Quotation fields:**
- Identity and status: `id`, `reference`, `status` (what users see: `expired` is derived), `storedStatus`, `editable`.
- Parties: `customer` and `agent` (`{ id, name }`), `preparedBy`.
- Route and cargo: `mode`, `direction`, `origin`, `destination`, `incoterm`, `cargoSummary`, `packages`, `grossWeightKg`, `volumeCbm`.
- Text: `terms`, `internalNote`.
- Dates: `issueDate`, `validUntil` (`YYYY-MM-DD`), `sentAt`, `sentTo`, `decidedAt`.
- Links: `duplicatedFrom` (`{ id, reference }`), `booking` (`{ id, reference, status }`).
- Money: `currency` (always `KES`), `totals` (`{ subtotal, tax, total }`).
- Each line: `{ id, chargeTypeId, description, quantity, unitPrice, taxCategory, taxRate, sortOrder, amounts: { net, tax, total } }`.
- Timestamps: `createdAt`, `updatedAt`.

**Booking fields:**
- `id`, `reference`, `status` (`pending`, `confirmed`, `completed`, `cancelled`), `quotation`.
- Parties: `customer`, `agent`, `carrier`, `carrierBookingNumber`.
- Route and cargo: `mode`, `direction`, `origin`, `destination`, `cargoSummary`.
- Dates: `plannedEtd`, `plannedEta`, `confirmedAt`, `cancelledAt`, `cancellationReason`.
- `createdBy`, `createdAt`, `updatedAt`, `creditChecks?`.

**Rules:**
- **Money and decimals:** amounts, quantities and rates are sent and returned as decimal strings. A quantity has up to 3 decimals, above 0 and up to 1,000,000. A unit price has up to 2 decimals, up to 1,000,000,000. A tax rate is 0–100 with up to 2 decimals.
- **Totals** are calculated by the server and never accepted from the client (unknown fields are refused with 400). Each line's net is quantity × unit price rounded to the cent, half away from zero, and its tax is net × rate rounded the same way, as in `lib/money.ts`. The total must be above zero.
- **Tax category:** a line's `taxCategory` defaults to the charge type's category, or `standard` without one.
- **Header rules:** origin and destination must differ. The issue date cannot be in the future. Valid-until is on or after the issue date. Up to 50 lines. On a sent quotation, the issue date cannot be moved after the Nairobi day it was sent (400 on `issueDate`; added 2026-11-20).
- **Expiry:** a draft or sent quotation is `expired` once its valid-until date has passed on the Nairobi calendar. It is still valid on that day. Expired quotations cannot be edited or change status; duplicate them instead.
- **Status flow:** `draft → sent → accepted | declined`, and `accepted → declined` while not booked. `sentAt` and `decidedAt` cannot be in the future or before the issue date, and a decision cannot be before the quotation was sent. Nothing is emailed.
- **Parties:** the customer must hold the `customer` role and must not be archived, on hold or closed (409 with an explanation; on hold and closed added 2026-11-26). Quotation views include `customerNewWorkBlock` (`archived`, `on_hold`, `closed` or `null`). An agent must hold `agent`, and a carrier must hold `carrier`.
- **Bookings:** an accepted quotation converts to exactly one booking, which copies its customer, agent, mode, direction, route and cargo. A cancelled booking cannot be replaced by converting again.
- **Credit limit** (decided 2026-11-20). A check runs when the customer has a credit limit and the outstanding balance plus the booking's value exceeds it. The outstanding balance is the same figure as `billing.account.outstanding`; the value is the quotation total, or `estimatedValue` for a booking without a quotation (required when the customer has a limit).
  - Without a `creditDecision`, the response is 409 with `details[0] = { field: 'creditDecision', exposure, creditLimit, attemptedAmount, canOverride }`.
  - `creditDecision: { decision: 'proceed', reason }` needs `credit.override` (403 otherwise) and creates the booking.
  - `{ decision: 'blocked', reason }` records the decision and returns 409 with `details[0].decision = 'blocked'`; no booking is created.
  - `{ decision: 'request_approval', reason }` (added 2026-11-20, LOG-20261120-1514-credit-approval; anyone with `quotations.manage`) creates the booking as `pending` and **awaiting credit approval**. No `CreditCheck` row is written yet; the request, its figures and reason are kept in the audit log (`credit_approval_requested`).
  - **Approval:** `POST /api/bookings/:reference/credit-approval`. `approve` writes a `proceed` CreditCheck (exposure recalculated at that moment, the value as requested); `reject` writes `blocked` and cancels the booking with the reason "Credit approval rejected: …". A booking awaiting approval cannot be confirmed (409). Booking responses carry `creditApproval: { state: 'awaiting' | 'approved' | 'rejected', requestedBy, requestedAt, reason, exposure?, creditLimit?, attemptedAmount? }` or `null`; the money figures appear only with `parties.billing.view`.
  - **On-hold and closed customers (repository owner, 2026-11-27, §17 question 17):** a pending booking of such a customer cannot be confirmed (`POST …/confirm`) or credit-approved (409 explaining the status; `details` field `customerId`). Cancelling and rejecting are still allowed. Booking responses carry `customerNewWorkBlock` (`archived`, `on_hold`, `closed` or `null`).
  - Every decision is stored in `CreditCheck` and the audit log.
- **Frontend use (2026-11-20):** the Customers page links to `/quotations?customerId=<id>`, which calls `GET /api/quotations?customerId=`. The convert form sends `carrierId`, `carrierBookingNumber`, `plannedEtd` and `plannedEta` when filled in. A quotation whose booking was cancelled is shown as "Booking cancelled" (from `booking.status`); it cannot be converted again.
- **Fictional data:** `npm run db:seed:demo` also adds 8 quotations with the frontend demo references (`QT-2609-0038` to `QT-2610-0057`) and 2 confirmed bookings (`BKG-2610-0001`, `BKG-2610-0002`), and moves the counters forward past them.
- **Not built in Phase 2:** booking edits after creation, `completed` (set once shipments exist, Phase 3), sending quotations, server PDFs.

## Needed (not implemented)

| Data-access function | Proposed endpoint | Returns (`lib/types.ts`) |
|---|---|---|
| `getShipments()` | `GET /shipments?view=&mode=&q=` | `Shipment[]` |
| `getShipment(ref)` | `GET /shipments/:reference` | `Shipment` (404 if unknown) |
| `getDocuments(ref?)` | `GET /documents?shipment=` | `ShipmentDocument[]` (metadata only) |
| `getQuotations()` | `GET /api/quotations` (implemented, Phase 2; the live pages call it directly and demo pages still use demo data here) | `Quotation[]` |
| `getParties(type?)` | `GET /api/parties?role=` (implemented; agents, carriers and demo forms still use demo data here) | `Party[]` |
| `getInvoices(ref?)` | `GET /api/invoices?shipment=` (implemented, Phase 4B; the live finance and shipment pages call it directly, demo pages still use demo data here) | `Invoice[]` |
| `getPayments()` | `GET /api/payments` (implemented, Phase 4B, as above) | `Payment[]` |
| `getExpenses(ref?)` | `GET /expenses?shipment=` | `Expense[]` |
| `getRecentActivity()` | `GET /activity?limit=` | `ActivityItem[]` |
| `getTasks()` | `GET /tasks?status=&assignee=&due_before=` | `Task[]` (see Notifications and tasks below) |
| `getStaff()` | `GET /users?assignable=true` | `{ id, name }[]` (the UI uses names today) |
| `getShipmentFormOptions()` | Composed from `/parties` and `/users` | Customers, agents, staff, carrier suggestions |
| `getParty(id)` | `GET /parties/:id` | `Party` with `billing` or `routes` |
| `getQuotationFormOptions()` | Composed from `/api/parties` (implemented for the live form in `lib/api/quotation-options.ts`; demo forms still use demo data) | Customers, agents, default terms |

## Before real operational data is handled

1. Authentication and role-based authorisation on every endpoint (none exist).
2. Remove or protect `GET /`.
3. CORS origin and API URL configured per environment (CORS is hard-coded to `http://localhost:3000`).
4. Private, access-controlled file storage for documents (never `public/`).
5. Write operations with server-side validation (see below). Until they exist, the UI's create/edit forms save to an in-browser session store only and say so.
6. KRA iCMS and M-Pesa only after real, authorised access. Until then the UI labels both "pending".

## Write operations needed for shipments and delays (phase 1 UI)

The shipment and delay forms exist in the UI but have **no backend**. Saving
updates `lib/data/session-store.tsx`, an in-memory React store seeded from
`lib/data`. It survives client-side navigation, and is lost on reload or in
another tab. Nothing is written to the backend, `localStorage` or any other
storage. To connect the API, replace the store mutations with calls to the
endpoints below and re-read data afterwards.

Validation rules are in `lib/shipment-form.ts`, `lib/delay-form.ts` and
`validateMilestoneUpdate` in `lib/shipment-changes.ts`. The server must enforce
the same rules, because client-side validation can be bypassed. All date-times
are ISO 8601 with offset. The UI enters them in Africa/Nairobi time (+03:00).

| Method | Path | Body | Returns | Notes |
|---|---|---|---|---|
| POST | `/shipments` | `ShipmentInput` (`lib/shipment-form.ts`) | `201` `Shipment` | Server assigns `reference` (`FMS-<MODE>-<YYMM>-<NNNN>`, unique, concurrency-safe sequence), default milestones, `createdAt`, the first history event, and the author from the signed-in user. |
| PATCH | `/shipments/:reference` | Partial `ShipmentInput` + optional `note` | `200` `Shipment` | Server records history events (`ShipmentEvent`) for status, estimated and actual date changes, and completes matching milestones when actual dates are set. `409` on a stale update (send `updatedAt` or an ETag). |
| PATCH | `/shipments/:reference/milestones/:index` | `{ state, at?, location? }` | `200` `Shipment` | Chronology rules as in `validateMilestoneUpdate`. Prefer stable milestone IDs over indexes in the real API. |
| POST | `/shipments/:reference/delays` | `DelayInput` (`lib/delay-form.ts`) | `201` `ShipmentDelay` | Server sets `id`, the first action entry and the author. `revisedExpectedAt` must be later than `originalExpectedAt`. |
| PATCH | `/shipments/:reference/delays/:id` | Partial `DelayInput` | `200` `ShipmentDelay` | Server appends automatic `DelayAction` entries describing each change. |
| POST | `/shipments/:reference/delays/:id/actions` | `{ at, note }` | `201` `DelayAction` | Manual "action taken" entries. |
| GET | `/shipments/:reference/events` | — | `ShipmentEvent[]` | Full change history (the demo data has none before the session). Could also be embedded in `GET /shipments/:reference`. |

Validation errors should return `422` with `{ errors: { [field]: message } }`,
using the field names of the form types, so the UI can show each message next to
its field and in the error summary.

Derived values the UI calculates (the API may return them instead):

- **Current ETA** (`currentEta` in `lib/metrics.ts`): the revised date of the most recently identified delay with `affectsEta`, otherwise the planned `eta`. The planned ETA is never overwritten.
- **Delay duration**: `revisedExpectedAt − originalExpectedAt`; unknown while no revised date is recorded.
- **Views** (`?view=delayed|attention|arriving|customs|active`): see `matchesView`.

Still required before these endpoints are used with real data:

- **Authentication and roles.** The UI has no permission checks; anyone can create, edit, change status and record delays. The intended roles (operations, documentation, management) are not enforced anywhere. Changes are attributed to "You (demo session)".
- **Customer notification.** `customerNotification` only records what staff did outside the system. Sending delay notices needs an email/SMS or customer-portal integration (not built) and an endpoint such as `POST /shipments/:reference/delays/:id/notifications` that returns delivery status. The UI must not show "sent" without that status.
- **Customs.** New shipments start with customs status "Not started". Customs fields are not editable in the UI yet.
- **Other pages.** The Customs page still reads the static demo data, so shipments created in the session do not appear there yet. (Since phase 2, the Customers & agents pages read shipments and quotations from the session store.)

## Quotations (phase 2 UI)

> **Superseded for the backend by "Implemented (Phase 2: quotations and bookings)" above** (2026-11-20). This section is the original proposal for the demo UI. Where they differ, the implemented section and the approved conventions win:
> - the `/api` prefix;
> - errors as 400 with `details`;
> - decimal strings instead of cents;
> - KES only;
> - sent quotations are still editable;
> - conversion creates a booking, not a shipment.

Same session-store approach as above. Rules: `lib/quotation-form.ts`,
`lib/quotation-changes.ts`, `lib/quotations.ts`, `lib/money.ts`.

| Method | Path | Body | Returns | Notes |
|---|---|---|---|---|
| GET | `/quotations?status=&customer=&agent=` | — | `Quotation[]` | Replaces `getQuotations()`. |
| GET | `/quotations/:reference` | — | `Quotation` | 404 if unknown. |
| POST | `/quotations` | `QuotationInput` + optional `duplicatedFrom` | `201` `Quotation` | Server assigns `reference` (`QT-<YYMM>-<NNNN>`, concurrency-safe), status `draft`, history event, author. |
| PATCH | `/quotations/:reference` | Partial `QuotationInput` | `200` `Quotation` | Drafts only (`409` otherwise). A sent quotation is never edited; it is duplicated. |
| POST | `/quotations/:reference/status` | `{ status, sentAt?, sentTo?, decidedAt?, note? }` | `200` `Quotation` | Allowed transitions in `quotationTransitions`. Dates not in the future, not before issue; decision not before sending. |
| POST | `/quotations/:reference/booking` | `{ shipmentReference }` or a `ShipmentInput` to create one | `200` `{ quotation, shipment }` | Accepted only. Sets status `booked` and links the shipment. Creating the shipment and booking should be one transaction. |
| GET | `/quotations/:reference/pdf` | — | `application/pdf` | Optional. The UI prints with the browser today. A server PDF needs company letterhead and details, which are not configured anywhere. |

Money:

- Amounts are integers in minor units (`unitPriceMinor`).
- Quantities have up to 3 decimals, tax rates up to 2.
- Each line is net = round(qty × unit price) and tax = round(net × rate), both to the nearest cent, half away from zero (`lineAmounts`).
- The server must compute totals itself and not trust client totals.
- Currencies are KES or USD; no exchange-rate conversion is done.

Expiry: draft or sent quotations past `validUntil` count as expired
(`effectiveQuotationStatus`). The demo calculates this as at the fixed demo
date. A real API should use the server clock and may store the transition.

**Sending (not built).** There is no email or customer-portal integration.
"Sent" only records what staff did outside the system (`sentAt`, `sentTo`). A
real send needs `POST /quotations/:reference/send` with
`{ to, cc?, message? }`, returning a delivery record such as
`{ id, status: 'queued' | 'sent' | 'failed', providerMessageId? }`. It also needs
an email provider, a sender domain and the PDF attachment above. The UI must not
show "sent" from that endpoint until the status confirms it.

## Customer billing and service history (phase 2 UI)

| Method | Path | Returns | Notes |
|---|---|---|---|
| GET | `/parties/:id` | `Party` incl. `billing` (customers) or `routes` (agents) | Replaces `getParty()`. |
| PATCH | `/parties/:id/billing` | `BillingProfile` | Not built in the UI (billing is read-only). Needs finance-role permission. Validate the KRA PIN format server-side if it is stored. |
| GET | `/parties/:id/account` | `{ invoicedKes, paidKes, outstandingKes, overdueKes, overdueCount, creditLimitKes?, availableCreditKes? }` | The UI calculates an *indicative* version from invoices (`accountSummary`). The authoritative figure must come from the finance ledger, including credit notes, unapplied payments and multi-currency invoices. None of these exist in the demo. |
| GET | `/parties/:id/history?from=&to=&kind=` | `HistoryEntry[]` (`lib/customer-history.ts`) | Server-side, paginated version of `buildCustomerHistory`. It should come from an audit/event log rather than be rebuilt from current records, so past status changes are not lost. |

Demo data gaps that the real data must fill:

- **Billing profile:** KRA PIN, phone and credit limit are not recorded for any customer. Addresses are placeholders.
- **Payments:** payment `p-04` refers to invoice `INV-2609-0081`, which is not in the demo invoices.
- **Linking:** invoices and payments are matched to customers by name; the real API should use customer IDs.

## Agent routes and relationships (phase 2 UI)

| Method | Path | Returns | Notes |
|---|---|---|---|
| GET | `/parties/:id/routes` | `AgentRoute[]` | Demo routes are derived from the jobs each agent appears on. They are not agreements or rate cards. |
| POST/PATCH/DELETE | `/parties/:id/routes[/:routeId]` | `AgentRoute` | Not built in the UI. |
| GET | `/shipments?agent=&customer=` | `Shipment[]` | The list page already filters on `?agent=` (name) and `?customer=` (id). The real API should filter by agent ID. |
| GET | `/invoices?agent=:id` | `Invoice[]` | Customer invoices on jobs the agent handled. **Agent charges and payables** (what the forwarder owes the agent) are not modelled at all. They need a payables/supplier-invoice API. |

`Shipment.agentRouteId` and `Quotation.agentName` are new optional fields. Both
are validated against the selected agent (`validateShipmentForm`).

## Document uploads and storage (phase 3 UI)

**What the UI does today (demo only):**

- The user selects up to 10 files per upload on `/documents/upload` and picks a shipment (the customer comes from the shipment) and a document type.
- Each file is checked in the browser (`lib/document-upload.ts`). It must be PDF, JPEG, PNG, DOC/DOCX or XLS/XLSX, and not empty. It may be at most 10 MB, with a session total of 100 MB. The extension, the browser-reported MIME type and the leading bytes must all agree.
- Valid files are copied into the tab's memory as `Blob`s in `lib/data/session-store.tsx`. Open and Download use temporary `blob:` URLs, which are released after a short delay.
- These URLs exist only in that tab and are not reachable by anyone else. Nothing is uploaded, written to `public/`, sent to the backend or kept after reload.
- Each file becomes a `ShipmentDocument` with status `received` (`attachUploads` in `lib/document-changes.ts`). The first file fulfils an outstanding requirement of the same type (`missing` or `rejected`), so it does not duplicate it.
- Received documents can be verified, or rejected with a reason (`validateReview`, `applyReview`).

Browser checks are only a usability aid. **The server must repeat every check.**

**Storage requirements for production:**

1. **Private object storage.** Use a non-public bucket or container, with server-side encryption. Do not use the Next.js `public/` folder or any public URL. Object keys must not be guessable (e.g. `documents/<uuid>`), and the original file name is kept as metadata only.
2. **Access control on every read and write.** Check the user's role (operations, documentation, finance, management) and, for portal users, that the shipment belongs to their customer or agent account.
3. **Short-lived downloads.** Downloads go through an authorised endpoint that streams the file, or returns a signed URL that expires within minutes. Send `Content-Disposition` with a sanitised file name and `X-Content-Type-Options: nosniff`.
4. **Server-side validation.** Check size limits, the format allow-list and the leading bytes. Add malware scanning before a file becomes available, with a `scanning` → `available` or `quarantined` state the UI can show.
5. **Audit log.** Record uploads, downloads, reviews and deletions, with user and time.
6. **Retention and deletion policy.** This needs a business and legal decision (customs records retention). Not decided.

| Method | Path | Body | Returns | Notes |
|---|---|---|---|---|
| GET | `/documents?shipment=&customer=&status=&type=` | — | `ShipmentDocument[]` (metadata only) | Replaces `getDocuments()`. `file` holds name, size, type, upload time and author. It never includes a URL. |
| POST | `/shipments/:reference/documents` | `multipart/form-data`: `type`, `note?`, `files[]` | `201` `ShipmentDocument[]` | Server validates, stores privately and links to the shipment and its customer. It fulfils an open requirement of the same type as `attachUploads` does. `413` too large, `415` unsupported type, `422` validation. Report results per file, so a partial failure is clear. |
| GET | `/documents/:id/file` | — | File stream, or `{ url, expiresAt }` | Authorised. Never cached publicly (`Cache-Control: private, no-store`). |
| POST | `/documents/:id/review` | `{ decision: 'verified' \| 'rejected', reason? }` | `200` `ShipmentDocument` | `reason` required for rejection. Only from `received`. Records reviewer and time. |
| DELETE | `/documents/:id/file` | — | `204` | Not in the UI. Needs permissions and an audit trail; may be forbidden after verification. |
| POST | `/shipments/:reference/documents/requirements` | `{ type }` | `201` `ShipmentDocument` (status `missing`) | Optional. Lets staff list which documents a job needs. The UI has no form for this yet. |

Not built in the UI:

- Removing or replacing a file after it was added. A wrong file can be rejected and the right one uploaded.
- Customer-level documents that are not tied to a shipment.
- File previews inside the app. Files open in a new tab using the browser's own viewer.
- Virus scanning states.

## Expenses and profitability (sidebar restructure UI)

`Expense` gains `category` (`carrier`, `transport`, `handling`, `storage`, `customs`, `agent_fees`, `other`). Cost estimates are a new `CostEstimate { shipmentReference, category, estimatedKes }`. Profit rules are in `lib/profitability.ts`; with a backend they should be computed on the server from the same definitions.

| Method | Path | Body | Returns | Notes |
|---|---|---|---|---|
| GET | `/expenses?shipment=&category=&status=` | — | `Expense[]` | Replaces `getExpenses()`. Finance and management, plus operations for the jobs they handle. |
| POST | `/shipments/:reference/expenses` | `{ category, description, payee, amountKes, incurredAt, status? }` | `201` `Expense` | Replaces `recordExpense` in the session store. Server sets the author and time, starts at `pending_approval` unless the user may approve, and writes an audit entry. |
| POST | `/expenses/:id/approve`, `/expenses/:id/mark-paid` | — | `200` `Expense` | Finance or management only. Not in the UI. |
| GET | `/shipments/:reference/costing` | — | Estimates, expenses, quoted and invoiced totals, profit figures | Replaces `getCostEstimates()` and the client-side calculation. |
| PUT | `/shipments/:reference/cost-estimates` | `CostEstimate[]` | `200` | Not in the UI (estimates are read-only demo data). |

## Reports (sidebar restructure UI)

The reports page computes everything in the browser (`lib/reports.ts`). With real data volumes this should move to `GET /reports/<name>?from=&to=&customer=&status=&mode=` endpoints returning the same aggregates, with access limited by role. CSV downloads are generated in the browser from the figures on screen; scheduled or emailed reports are not built.

## Users, permissions, settings and audit log (sidebar restructure UI)

All three pages are previews. Nothing is enforced or saved.

- Users: `GET/POST /users`, `PATCH /users/:id` (role, status), and sign-in. The intended role matrix is in `lib/access.ts`. Every API route must check the caller's role; the UI only mirrors the result.
- Settings: `GET/PUT /settings` (company details, currencies, numbering, charge categories), administrator only.
- Audit log: `GET /audit-log?record=&user=&from=&to=`, append-only and written by the backend for every create, update, review, approval and permission change. The preview builds its list from the change histories in the session store.

## Notifications and tasks (frontend demo, `/notifications`)

What the UI does now:

- **Notifications** are not stored. `lib/notifications.ts` works them out in the browser from the current records, against the fixed demo date. Each has a stable id.
- **Rules:**
  - Arrivals due within 7 days.
  - Open or monitored delays on active shipments.
  - Missing or rejected documents on active shipments. These are high priority once the cargo is at destination.
  - Received or verified documents whose `expiresAt` is within 14 days or already passed.
  - Quotations sent and awaiting a decision (medium within 3 days of expiry), accepted but not booked, or still a draft.
  - Unpaid invoices past their due date (high after 30 days).
- **Read state:** "Read" markers are kept in the tab only.
- **Tasks** are created, edited, reassigned, re-dated and re-prioritised in the session store (`lib/task-changes.ts`). They have statuses open, in progress, done and cancelled. Each change adds an automatic follow-up note, and users can add their own notes. A task can link to a shipment, quotation, document or invoice.
- **Nothing is sent** (no email, SMS or push), and assigning a task notifies nobody.

New fields: `ShipmentDocument.expiresAt` (optional; entered on the upload page), and on `Task`: `details`, `status`, `quotationReference`, `documentId`, `invoiceNumber`, `notes[]`, `createdAt`, `createdBy`, `completedAt`, `updatedAt`.

Backend functionality required:

| Method | Path | Body | Returns | Notes |
|---|---|---|---|---|
| GET | `/notifications?unread=&kind=` | — | `AppNotification[]` for the signed-in user | Generated on the server by a scheduled job using the same rules, filtered by role (finance sees invoice alerts, operations sees shipment alerts). Stored, so read state and history persist. |
| POST | `/notifications/read` | `{ ids: string[], read: boolean }` | `204` | Per user. |
| GET/PUT | `/notification-preferences` | channels per kind (in-app, email, SMS), quiet hours | | Needs the user accounts from the users and permissions work. |
| — | Delivery | — | — | Email/SMS provider integration, retry and an audit of what was sent to whom. Customer-facing messages (e.g. delay notices) need consent and templates. Not built. |
| GET | `/tasks?status=&assignee=&priority=&due_before=&shipment=&quotation=&document=&invoice=` | — | `Task[]` | Replaces `getTasks()`. |
| POST | `/tasks` | `TaskInput` | `201` `Task` | Server sets the id, author and time, checks that the assignee is an active staff account, and checks that linked records exist and are visible to the user. |
| PATCH | `/tasks/:id` | partial `TaskInput` | `200` `Task` | Records an automatic note per change, as `applyTaskUpdate` does. |
| POST | `/tasks/:id/notes` | `{ note }` | `201` `TaskNote` | Max 300 characters. |
| — | Reminders | — | — | Scheduler for due and overdue reminders to the assignee; escalation rules. Not built. |

Every task and notification-read change should also go to the audit log.

## Shipments API (implemented, Phase 3, 2026-11-26)

Branch `feature/shipments-phase3`. All routes need sign-in; reads need `shipments.view`, writes `shipments.manage`. Times are ISO 8601; decimal quantities are strings.

| Method and path | Purpose |
|---|---|
| `GET /api/shipments?view=&status=&mode=&customerId=&bookingReference=&q=&limit=&offset=` | List. `view`: `all`, `active`, `attention`, `delayed`, `arriving`, `customs`. Returns `{ items, total, counts }`, with `counts` per view for the other filters |
| `GET /api/shipments/options/staff` | Active staff for assignment and follow-up |
| `GET /api/shipments/:reference` | Detail: milestones (with derived `state`), issues (with `actions`), containers, customs summary, `currentEta`, `needsAttention`, `history` |
| `POST /api/shipments` | Create from `bookingReference` (confirmed bookings only) or standalone (`customerId`, `mode`, `direction`, `origin`, `destination`, `cargoDescription`, `eta` required) |
| `PATCH /api/shipments/:reference` | Details, estimates, corrections to `atd`/`ata`; customer, mode and direction are fixed |
| `POST /api/shipments/:reference/status` | `{ status, atd?, ata?, deliveredAt?, note? }`; delivered needs `deliveredAt` and is final; arrived needs `ata` |
| `PATCH /api/shipments/:reference/milestones/:id` | `{ actualAt?, plannedAt?, location?, note? }`; `actualAt: null` marks it not done |
| `POST /api/shipments/:reference/issues`, `PATCH …/issues/:id`, `POST …/issues/:id/actions` | Delays (`type: delay`, `reason`, `originalExpectedAt`, optional `revisedExpectedAt`, `affectsEta`) and other issues; status, resolution, customer notification; action notes |
| `POST /api/shipments/:reference/containers`, `DELETE …/containers/:id` | ISO container numbers (four letters, seven digits) |

Bookings: `GET /api/bookings/:reference` now includes `shipments` (`reference`, `status`); cancelling a booking with shipments answers 409.

Since 2026-11-27 (repository owner, `CLAUDE.md` §17 questions 19 and 20): `POST /api/shipments` with a `bookingReference` answers 409 when the booking's customer is on hold, closed or archived; delivering the last undelivered shipment of a booking sets the booking to `completed`.
