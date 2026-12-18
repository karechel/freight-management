# Backend implementation plan

Status: **approved by the repository owner on 2026-11-03. Phase 0 is merged to `main`. Phase 1 is built and verified** on `feature/customers-phase1`, not yet merged (see the "As built" notes in §6). Phase 2 has not started. *(Update 2026-11-20: Phase 1 was merged as PR #4 (`d966e35`) on 2026-11-04. Phase 2 is built and verified, committed and pushed on `feature/quotations-phase2`, and awaits PR review; see its "As built" notes in §6.)* Decisions on the formerly open items are in §7. The audit behind this plan is in the root `CLAUDE.md` (LOG-20261029-2146-backend-audit).

## 1. Decisions

| Topic | Decision |
|---|---|
| Development data | Fictional data only throughout development. No real client data in development databases, tests, screenshots or commits. |
| Client data | Importing the client's real data is a separate phase before production launch (§6, Phase 5). |
| Validation | `class-validator` and `class-transformer`, with NestJS's built-in `ValidationPipe` configured globally. Every incoming request is validated through a DTO. |
| Authentication | `@nestjs/jwt`, plus Node's built-in `crypto` for password hashing. Delivered in Phase 0. |
| Authorization | Guards on the backend enforce roles and permissions on protected endpoints. The UI hiding a button is never the control. |
| Customer ids | Numeric database ids in API URLs. Any customer reference code stays a separate field and is not part of this plan. No migration needed. |
| Reference formats | Configurable by an authorized administrator without code changes. Existing frontend formats are the defaults. Issued references never change and must be unique (§3). |

## 2. API conventions

- **Routes:** resources under `/api`, for example `/api/parties/12`. `GET /health` stays where it is. `GET /` is removed.
- **Errors:** one format: `{ statusCode, error, message, details[] }`, where `details` lists field-level problems.
  - Validation failure: 400.
  - Not signed in: 401.
  - Not permitted: 403.
  - Not found: 404.
  - Duplicate or conflicting state: 409 (PostgreSQL `23505`).
  - Linked record missing: 422 (PostgreSQL `23503`).
- **Money:** exact decimal strings such as `"1250.00"`. Totals and balances are summed in SQL, never with JavaScript floats.
- **Dates:** instants are ISO 8601 with offset. Calendar dates are `YYYY-MM-DD`, read on the Africa/Nairobi calendar.
- **Lists:** `limit` and `offset`, returning `{ items, total }`.
- **Contracts:** every endpoint is documented in `Frontend/frontend/docs/api-contracts.md` as its phase is delivered.

## 3. Configurable reference numbers

**Requirements (repository owner):** an authorized administrator can change prefixes and numbering formats without a code change; already-issued references stay as they are; references are unique.

**One schema addition is needed** (additive; approved, see §7): a `ReferenceFormat` table.

| Column | Purpose |
|---|---|
| `documentType` (unique) | shipment, quotation, invoice, booking, credit_note, payment, customs_entry |
| `template` | For example `FMS-{MODE}-{YYMM}-{SEQ:4}` |
| `resetPolicy` | `never`, `yearly` or `monthly`: when the running number restarts |
| `updatedById`, `updatedAt`, `createdAt` | Who changed it and when (each change is also written to `AuditLog`) |

`NumberSequence` is reused as it stands. `prefix` holds the document type, and `year` holds the counter's period: `0` for never, `2026` for yearly, `202611` for monthly.

**Starting formats:**

| Document | Template | Example | Source |
|---|---|---|---|
| Shipment | `FMS-{MODE}-{YYMM}-{SEQ:4}` | `FMS-SEA-2610-0041` | Existing frontend |
| Quotation | `QT-{YYMM}-{SEQ:4}` | `QT-2610-0057` | Existing frontend |
| Invoice | `INV-{YYMM}-{SEQ:4}` | `INV-2610-0112` | Existing frontend |
| Booking | `BKG-{YYMM}-{SEQ:4}` | `BKG-2611-0001` | Proposed, same pattern |
| Credit note | `CN-{YYMM}-{SEQ:4}` | `CN-2611-0001` | Proposed, same pattern |
| Payment receipt | `RCT-{YYMM}-{SEQ:4}` | `RCT-2611-0001` | Proposed, same pattern |
| Customs entry | `CE-{YYMM}-{SEQ:4}` | `CE-2611-0001` | Proposed, same pattern |

All start with `resetPolicy = never`, matching the frontend's description: "NNNN is a running number" that continues rather than restarting each month or for each mode.

**How generation works:**
1. The service reads the document type's current format.
2. Inside the same transaction that creates the record, it increments the counter in one atomic `UPDATE … RETURNING`, which also serializes concurrent requests. If the record fails to save, the increment rolls back with it, so no number is lost.
3. It renders the template. Date tokens use the Africa/Nairobi date. Numbers grow past their padding rather than being cut off (`9999`, then `10000`).
4. It stores the result as plain text on the record. Later format changes cannot alter it, because issued references are never recalculated.

**How uniqueness is guaranteed:**
- Each record's `reference` or `number` column already has a database unique constraint, which is the final guarantee.
- If a format change makes a new reference match an old one (for example after restarting a counter), the service takes the next number and retries, a limited number of times, then returns a 409. It never overwrites.

**Rules checked when an administrator saves a format:**
- Exactly one `{SEQ:n}`, with padding from 1 to 10.
- Only known tokens: `{YYYY}`, `{YY}`, `{MM}`, `{YYMM}`, plus `{MODE}` for shipments only.
- Literal text limited to `A–Z`, `0–9` and `-`. References appear in URLs such as `/shipments/FMS-SEA-2610-0041`, so `/` and spaces are not allowed.
- Rendered length of at most 40 characters.
- `yearly` needs a year token and `monthly` needs year and month tokens, so a restarted counter does not knowingly repeat references.

**Administration:**
- `GET /api/reference-formats`.
- `PATCH /api/reference-formats/:documentType`, which requires the `settings.references.manage` permission (admin only at first).
- `POST /api/reference-formats/preview`, which shows the next reference before saving.
- The read-only Numbering table on the Settings page becomes an editor, shown only to permitted users.

## 4. Authentication and authorization design

- **Passwords:** `crypto.scrypt` with a per-user random salt and N=2^17, r=8, p=1. The stored value (`User.passwordHash`) records its parameters, so they can be strengthened later and hashes upgraded at next login. Comparison uses `timingSafeEqual`. Minimum length 12 characters.
  - Node 24.20 also offers `crypto.argon2`. It's a newer API, so scrypt is the plan; the stored format leaves room to switch.
- **Tokens:** short-lived JWT (8 hours), signed with `JWT_SECRET` from the environment, which must be present and at least 32 characters at startup. No refresh tokens at first; users sign in again.
- **Every request:** a global guard makes endpoints protected by default; only `@Public()` routes (login, health) are open. It loads the user's status and permissions from the database, so disabling a user or changing a role applies immediately.
- **Permissions:** a `@RequirePermission('code')` decorator checks `Permission` and `RolePermission` rows, so the matrix stays adjustable data.
- **Browser session:** the token lives in an HttpOnly cookie, not reachable from page scripts.
  - Next.js server code reads the cookie and forwards the token.
  - Browser actions go through a same-origin Next.js route that adds it.
  - Exact Next.js APIs are confirmed against `node_modules/next/dist/docs/` first, as `Frontend/frontend/AGENTS.md` requires.
- **Login attempts:** a simple in-memory limit per email and IP in Phase 0. Added hardening (`helmet`, a shared rate limiter) is a separate dependency decision before launch.
- **Credit-limit override:** `credit.override` for finance, management and admin only, recorded in `CreditCheck`. Checked at booking (Phase 2) and at invoicing (Phase 4).

## 5. Data for development

- **Reference data (always needed):** roles, the permission matrix (`docs/database-design.md` §6), charge types, the 5-year retention policy and the default reference formats. An idempotent script, safe to re-run.
- **First admin:** created by the same script from environment variables. No password is committed.
- **Fictional business data (development only):**
  - A separate script based on the frontend's existing demo records, so pages look the same when they go live.
  - It uses `.example` emails and leaves KRA PINs empty, as the demo data does.
  - It records KES only and no M-Pesa, mapping or omitting demo values that conflict.
  - It sets counters to continue after seeded references.
  - It refuses to run when `NODE_ENV=production`.

## 6. Phases

Every phase: feature branch and PR; DTO validation; business rules in services and transactions; `AuditLog` entries for important changes; unit tests plus end-to-end tests; API contracts updated; frontend pages switched from demo to live through `lib/data` and the session store, keeping existing designs; `CLAUDE.md` updated.

**Phase 0: Backend foundation**
- Remove `GET /`. Add `CORS_ORIGINS` and `JWT_SECRET` to environment validation and `.env.example`. Declare `dotenv`. Close Prisma on shutdown. Fix the `supertest/types` type error.
- Global `ValidationPipe` and exception filter, including database error mapping.
- Authentication, guards and permissions (§4); `GET /api/auth/me`, login and logout.
- Shared services: audit log, reference generation and administration (§3), pagination, `updatedAt` handling.
- `ReferenceFormat` migration (after approval), seed scripts (§5).
- Frontend: POST, PATCH and DELETE in the API client with field errors, a login page, signed-out handling, the Numbering editor.
- Done when: unauthenticated and unpermitted requests are refused in end-to-end tests, concurrent reference generation produces no duplicates, and format changes leave issued references unchanged. **All verified 2026-11-03.**
- **As built, differences from the above:**
  - Sign-out only clears the cookie in the Next.js app, because tokens are not stored on the server. A stolen token stays valid until it expires (8 hours) unless the user is disabled.
  - Demo pages stay open without signing in. Each page moves behind sign-in as it goes live, so the app is still only safe with fictional data.
  - The fictional seed currently covers companies, contacts and staff accounts. Quotations and shipments, with their counters, are added in Phases 2 and 3.
  - The login limit counts failures per email, because the backend sees the Next.js server as the caller's address.
  - The `documentation` role shown in the frontend prototype is not seeded, because the repository owner's matrix doesn't list it. It can be added as data.

**Phase 1: Customers**
- `/api/parties?role=customer`: search, status filter, paging; `GET /:id` with contacts and calculated figures; create, update, archive, restore; contacts add, edit, remove.
- Rules: required name, valid email, KRA PIN format and uniqueness, payment terms 0–365, credit limit ≥ 0. Only finance, management and admin change terms or limits. Customers are archived, never deleted.
- Frontend: Customers list and detail go live; new create and edit forms from the existing form components.
- **As built, differences and additions:**
  - No schema change and no migration. `Party` has no relation fields back to its roles and contacts, so the list and the calculated figures use SQL.
  - Account status has its own permission, `parties.status.manage`, for management and admin only (decided 2026-11-04). Finance changes terms and limits but not status. Existing databases get it by re-running `npm run db:seed`.
  - The KRA PIN has no fixed format for now (decided 2026-11-04): up to 20 characters, unique, stored in upper case. This replaces the format rule above. It is an open field, not an administrator-configured format.
  - Archiving is refused while the customer has a shipment not yet delivered (decided 2026-11-04).
  - `/parties` now lists customers only. Agents and partners stay on `/agents`, on demo data, until Phase 4.
  - Numeric ids open live customers. Ids such as `c-001` still open the demo records, because demo shipments and quotations link to them until Phases 2 and 3.
  - Live and demo records are not connected, so a live customer's shipment and invoice figures stay at zero until those phases.
  - The Customers pages require sign-in. Other demo pages stay open.
  - Two people editing the same customer: the last save wins (accepted 2026-11-04). Every change is in `AuditLog`, but there is no warning.
- **For later phases:** nothing yet stops new work for an archived customer. Phases 2 and 3 must check `archivedAt` when creating quotations, bookings and shipments. The archive check looks only at shipments where the party is the customer; Phase 4 should decide the same for agents and carriers.

**Phase 2: Quotations and bookings**
- Quotations: CRUD with lines saved in one transaction, server-calculated totals, editable only while draft or sent, status endpoints, expiry from the valid-until date, duplicate.
- Bookings: converting an accepted quotation creates the booking automatically (409 if one exists); standalone creation, confirm, cancel with a reason. Charge types read endpoint.
- Credit-limit check at booking: warning, then proceed or block. Only `credit.override` holders may proceed; every decision is recorded in `CreditCheck`.
- Frontend: quotation pages go live; KES only; a minimal booking list and detail.

- **As built (2026-11-20, LOG-20261120-1412-phase2-done in `CLAUDE.md`; committed on `feature/quotations-phase2`, awaiting PR review):**
  - No schema change and no migration. No new permission codes:
    - quotations and bookings use `quotations.view` and `quotations.manage`, which the seed describes as covering bookings;
    - the override uses `credit.override`;
    - credit decisions on a booking are shown only with `parties.billing.view`.
  - **Credit rule (decided by the operator, 2026-11-20).** The check runs when the customer has a credit limit and the outstanding issued-invoice balance (the Phase 1 `outstanding` figure) plus the booking's value exceeds it.
    - The value is the quotation total, or an `estimatedValue` for a booking without a quotation (required when the customer has a limit). It is stored only in `CreditCheck`.
    - Until invoicing exists, the outstanding balance is always zero.
  - **Credit decisions:**
    - Without a decision, the API answers 409 with the figures.
    - "Proceed" needs `credit.override`.
    - "Stop" is recorded, and the API answers 409 without creating a booking.
  - **Quotations:**
    - Editable while `draft` or `sent`, as this plan says. The older frontend contract allowed drafts only.
    - `expired` is derived from `validUntil` on the Nairobi calendar and never stored.
    - Transitions follow the frontend's: `accepted → declined` is allowed until a booking exists.
    - Duplicating is `POST /api/quotations` with `duplicatedFrom`.
    - Totals are calculated in SQL with the frontend's rounding rule. A line's tax category defaults to its charge type's, or `standard`; this default should be part of the accountant's review of the tax defaults.
  - **Archived customers** are refused for new quotations, bookings and conversions, and when moving a quotation to them. Existing quotations of a customer archived later can still be edited and change status.
  - **Bookings:**
    - No edit endpoint; this plan lists none.
    - Confirm (pending only); cancel with a reason (pending or confirmed).
    - `completed` is left for Phase 3.
    - A cancelled converted booking cannot be replaced, because a quotation has at most one booking.
  - **Frontend:**
    - `/quotations` pages are live and require sign-in.
    - `/bookings` and `/bookings/[reference]` are new.
    - A reference the backend does not know falls back to the demo record, so demo pages' links still work.
    - No page creates a standalone booking yet (the API exists). *(Update 2026-11-20, LOG-20261120-1543-phase2-complete: the New booking page `/bookings/new` now does, with the same credit-warning choices as conversion.)*
  - **Fictional demo seed:** no quotations or bookings added yet. *(Update 2026-11-20, LOG-20261120-1501-phase2-batch1: added in `src/seed/demo-quotations.ts`, run by `npm run db:seed:demo` after the companies:
    - 8 quotations mirroring the frontend demo records, with the same references (`QT-2609-0038` to `QT-2610-0057`), one line each at 0% tax; fictional sent and decision times;
    - 2 confirmed bookings (`BKG-2610-0001`, `BKG-2610-0002`) for the two quotations the demo shows as booked;
    - counters only moved forward.
    It is separate from `seedDemo` because the end-to-end tests call `seedDemo` and expect fresh counters.)*
  - **Credit approval step (2026-11-20, LOG-20261120-1514-credit-approval; not committed).** The operator instructed: "implement this permission adjustment, add tests for Sales creating a booking and Finance/Management approving it". The exact adjustment was not written down. The question asking for it was declined and the instruction repeated, so this reading was implemented and recorded; the repository owner's approval is not confirmed.
    - Staff without `credit.override` (Sales) may book over the limit with `request_approval`. The booking is pending and awaits approval.
    - `credit.override` holders (Finance, Management, Admin) approve or reject it with `POST /api/bookings/:reference/credit-approval`, which needs `credit.override` + `quotations.view` and **not** `quotations.manage`. Rejecting cancels the booking. Confirmation waits for approval.
    - Unchanged: the credit rule, the seeded role permissions (no new codes, no seed change) and the schema. The awaiting state is derived from the `credit_approval_requested` audit entry and the booking's `CreditCheck` rows; a dedicated column would be clearer, but that is a schema change and was not authorized.
  - **Remediation batch 1 (2026-11-20), no new business rule:**
    - A sent quotation's issue date cannot be moved after the day it was sent.
    - A customer's "open quotations" leaves out expired ones.
    - A quotation whose booking was cancelled shows "Booking cancelled" and stays unconvertible.
    - The convert form takes carrier, carrier booking number and planned dates.
    - The Customers page links to the customer's quotations.
    - Demo fallback pages show the "Demo data" badge.
  - **Seeded permissions:** only admin holds both `quotations.manage` and `credit.override`, so in practice only an admin can proceed past a limit. Changing this is a permission-data decision for the repository owner.
- **Repository-owner decisions of 2026-11-26 (`CLAUDE.md` §17 answers, LOG-20261126-1725-phase2-owner-decisions):**
  - **Approved as built:** the credit rule (outstanding issued-invoice balance + this booking's value; other open bookings are not added; customers without a limit are not checked); the separate credit-approval workflow (Sales request, Finance/Management/Admin approve or reject, approver recorded, no `quotations.manage` for approvers); the permission matrix unchanged; one booking per quotation, no re-conversion (duplicate instead); no booking edits, pending or confirmed; last save wins for quotations, audited; the four Phase 1 decisions of 2026-11-04.
  - **Built on 2026-11-26:**
    - **On-hold and closed customers** are refused for new quotations, duplicates, moving a quotation to them, conversions and standalone bookings (409, explaining the status and that management or an administrator must make the account active). Existing records stay readable and editable without changing the customer. Quotation views carry `customerNewWorkBlock` (`archived`, `on_hold`, `closed` or null). Confirming or approving an existing pending booking is not blocked (it is not new work).
    - **Archiving** a customer is refused while they have undelivered shipments, pending or confirmed bookings, or open quotations (draft or sent and still valid, the same rule as the "open quotations" figure). The 409 names up to five references per kind in `details` (`shipments`, `bookings`, `quotations`).
    - **Tax settings:** `GET /api/charge-types/tax-settings` and `PATCH /api/charge-types/:id/tax` (`defaultTaxCategory`, `defaultTaxRate` 0–100), audited as `tax_update`, behind the new admin-only permission `settings.tax.manage` (seed data only; no schema change). Saved quotation lines keep their values. Settings › Tax settings edits them and marks them **provisional: not reviewed by the accountant**. Per-line half-away-from-zero rounding is unchanged.
  - **KRA PIN:** still no fixed format (up to 20 characters, unique, upper case). An admin-configurable format is a future requirement; it needs a settings store (a schema change) and is not part of Phase 2.
- **Repository-owner decisions of 2026-11-27 (`CLAUDE.md` §17 questions 17 and 18), built on `feature/quotations-phase2`:**
  - **Pending bookings of on-hold or closed customers** cannot be confirmed or credit-approved (409 explaining the status). Cancelling and rejecting stay possible. Booking views carry `customerNewWorkBlock`, and the booking page explains the block instead of offering Confirm or Approve.
  - **Archiving** is also refused while the customer has an **accepted quotation without a booking** (`details` field `acceptedQuotations`). A quotation with any booking, even a cancelled one, counts as booked.
  - **Tax settings (question 16, answered later on 2026-11-27):** stay administrator-only. Only admin holds `settings.tax.manage`; Finance does not receive it; the accountant reviews tax settings through an administrator. No permission change was needed.

**Phase 3: Shipments and tracking**
- Shipments from a booking or standalone (clearing-only). Server-side views: active, needs attention, arriving, customs, delayed.
- Milestones, delays with notes, containers, customs summary, history from `AuditLog`, current ETA from open delays. Status rules such as "delivered needs a delivery time".
- Frontend: shipment pages go live.
- **As built (2026-11-26, LOG-20261126-1952-phase3-shipments in `CLAUDE.md`; on `feature/shipments-phase3`, built before the Phase 2 merge at the user's instruction):**
  - No schema change and no migration; no new permission codes (`shipments.view` for every staff role, `shipments.manage` for operations and admin, as seeded).
  - Shipments are created from a **confirmed** booking (customer, mode and direction from the booking; route, cargo, carrier, agent and planned dates copied unless given; a booking may have several shipments) or standalone. References use the configured `FMS-{MODE}-{YYMM}-{SEQ:4}` format. Every shipment needs a planned ETA.
  - New standalone jobs are refused for archived, on-hold and closed customers; shipments from an existing booking only for archived customers (open question, `CLAUDE.md` §17 question 19).
  - Status rules: delivered needs a delivery time and is final; only delivered has one; arrived needs an arrival time; actual times are not in the future and in order; ETD ≤ ETA ≤ estimated delivery.
  - Milestones are stored rows; done, current and pending are derived from the recorded times. Departure and arrival milestones and the shipment's actual times are kept in step; delivery is recorded only through the status change.
  - Delays and other issues use `ShipmentIssue`; their actions and every other change are `AuditLog` entries on the shipment, which form its history. The current ETA is the revised date of the latest **open** delay that affects the ETA, otherwise the planned ETA.
  - Views (`active`, `attention`, `delayed`, `arriving` within 7 days, `customs`) are calculated in SQL, with counts per view. The customs summary reads the latest `CustomsEntry`; customs work itself stays in Phase 4.
  - A booking with shipments can no longer be cancelled (`CLAUDE.md` §17 question 20). `completed` bookings are still not set automatically.
  - Fictional demo shipments: `src/seed/demo-shipments.ts`, run by `npm run db:seed:demo`.
  - **Repository-owner decisions of 2026-11-27 (`CLAUDE.md` §17 questions 19–22):** a shipment is refused for a confirmed booking whose customer is on hold or closed, as for archived customers (409, `details` field `bookingReference`). When a shipment of a booking is delivered, the booking row is locked and, if every shipment of the booking is now delivered and the booking is confirmed, it becomes `completed` (audited on the booking as `complete`); simultaneous deliveries complete it exactly once. A completed booking cannot be cancelled and takes no new shipments. Delivered stays final, the planned ETA stays required, and the current ETA still comes from open delays only.

**Phase 4: Remaining modules (scope to be agreed)**
Documents with private storage, customs, finance (invoices, credit notes, payments, allocations, credit checks), tasks and notifications, reports, user management. Agents, suppliers and transporters reuse `/api/parties`.

- **Phase 4A as built (2026-12-01 to 12-02, `feature/users-partners-phase4a`; order and rules from the repository owner, 2026-12-01):** staff accounts first, with agents, suppliers, carriers and transporters. Endpoints in `Frontend/frontend/docs/api-contracts.md`.
  - **Schema:** one additive migration `20261201T1433_add_user_invitations_and_partner_deactivation`: `UserInvitation` (user, purpose `setup` or `reset`, unique `tokenHash`, `expiresAt`, `usedAt`, `revokedAt`, `createdById`) and `Party.deactivatedAt`.
  - **Staff accounts (`src/users/`):** `users.manage` for admin and management. Rules in `user-rules.ts`: only an administrator gives or removes `admin` or changes an administrator's account; no one changes their own roles or disables themselves; the last active administrator cannot be disabled or lose the role (checked under a lock on the admin role row). New accounts are `invited` without a password; a link token is 32 bytes from `crypto.randomBytes` (base64url), stored only as SHA-256, single use, 24 hours. Issuing a new link, disabling, or using a link cancels the account's other open links. Accepting sets the scrypt hash (unchanged algorithm, `src/auth/password.ts`) and makes the account `active`; roles never change there. Public routes `GET/POST /api/auth/links/:token`. Every step is audited without the token.
  - **Partners (`src/parties/`):** `partners.manage` (operations, admin) for partner records; `parties.manage` for customers; both for a party that is both. Payment terms, credit limit and account status are customer-only. **Deactivate/reactivate** (partners only) leaves existing work alone; `requireSelectablePartner` (`party-checks.ts`) refuses an archived or deactivated agent or carrier newly chosen for a quotation, booking or shipment, locking the row `FOR KEY SHARE`; links carried over from a booking or left unchanged are not re-checked. **Archive** locks the row `FOR UPDATE` and is refused, naming the records, for unpaid issued invoices (any party; this also applies to customers now), and for partners: undelivered shipments and pending or confirmed bookings naming them as carrier or agent, open or unbooked quotations naming the agent, planned or dispatched transport jobs, and unpaid supplier expenses. **Restore** of a partner needs `partners.restore` (admin only).
  - **Seed:** `ADDED_GRANTS` in `setup-data.ts` grants an existing permission to a role once (here `users.manage` to management), recorded in the audit log as `SetupGrant`, so an administrator's later removal is respected.
  - **Not covered:** disputes are not recorded anywhere yet, so they cannot block archiving; links are copied by the issuer (no email); the remaining Phase 4 modules. (Disputes: Phase 4B.)

- **Phase 4B as built (2026-12-03, `feature/finance-phase4b`; scope and rules from the repository owner, 2026-12-03):** receivables and disputes; supplier expenses follow in Phase 4C. Code in `src/finance/`; pure rules in `finance-rules.ts` (money as BigInt cents, never floats). Endpoints in `Frontend/frontend/docs/api-contracts.md`.
  - **Schema:** migration `20261203T1111_add_disputes_and_finance_cancellations`: `Dispute` (party, exactly one of invoice, shipment or expense, category, reason, open/resolved with who and when, CHECKs for one subject, a non-blank reason and resolution fields); `cancelledAt`/`cancellationReason` on `Invoice` and `Payment`; `Invoice.number` nullable, required once issued (CHECK).
  - **Invoices:** drafts per shipment (several allowed: the first, then supplementary ones). The first is prefilled from the accepted quotation behind the shipment's booking, with charge types' disbursement flags. Totals per line in SQL (`round(quantity × unitPrice, 2)`, VAT rounded per line, the quotation formula). Issuing locks the row, refuses archived customers (`FOR KEY SHARE`; on-hold and closed customers can still be invoiced for work done), runs the credit check (`CreditService.check` with `subject: 'invoice'`; proceed or stop only, recorded with `invoiceId`; a stop commits and then answers 409), takes the `invoice` reference, and freezes customer name (legal name if set), KRA PIN and totals. Balance = frozen total − issued credit notes − allocations of counted payments; state (`unpaid`, `part_paid`, `overdue`, `paid`) is derived.
  - **Credit notes:** created and issued in one step under the invoice row lock; at most the balance (`creditNoteProblem`), never on a draft; a paid invoice needs its allocation taken back first.
  - **Payments:** cheque (number and bank) or bank transfer (bank reference, unique among non-cancelled transfers; cleared on receipt). Actions `clear`, `bounce`, `cancel`, `reconcile` per `paymentActionProblem`. Allocations lock the payment, then the invoices in id order (the same lock credit notes take), and are checked by `allocationProblems`; a second allocation to the same invoice adds to the row. Taking an allocation back deletes that link row with an audit entry (before and after, reason).
  - **Disputes:** `disputes.invoice.open` (finance, admin), `disputes.shipment.open` (operations, admin), `disputes.resolve` (finance, management, admin); visibility follows `invoices.view` / `shipments.view`. Opening locks the party `FOR KEY SHARE` and is refused for an archived party. Archiving a party lists its open disputes (`openDisputes` in `archiveBlockers`). Opening and resolving are audited on the dispute and on the invoice or shipment.
  - **Not covered:** supplier expenses (4C), eTIMS submission, printing and emailing, bank feeds.

**Phase 5: Client data import (before production launch)**
A separate, planned phase: source data review, mapping, validation and dry runs on a non-production copy, reconciliation with the client, handling of existing reference numbers and counters, then production security hardening and launch checks. Real data enters only here, on approved infrastructure.

## 7. Decided by the repository owner (2026-11-03)

1. **`ReferenceFormat` migration:** approved (additive).
2. **Test database:** a separate local test database is approved, with migrations applied to it.
3. **Seed scripts:** approved on the repository owner's local development database.
4. **Bookings:** converting a quotation creates the booking automatically; minimal booking pages are added.
5. **Credit-limit checks:** at booking and at invoicing.
6. **Start:** Phase 0 on `feature/backend-foundation`, branched from `main`.
7. **Documentation:** committed directly to `main` before Phase 0 starts.
