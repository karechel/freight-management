# Browser checks (headless Chrome)

`scripts/browser-checks.mjs` drives the installed Google Chrome through the Chrome DevTools protocol and checks the live pages from end to end: sign-in, quotations, bookings, credit warnings and approvals, customer status and archiving rules, the tax settings, and (Phase 3) shipments and tracking. It has **no dependencies**: it uses Node's built-in `fetch` and `WebSocket` (Node 24.20.0) and the Chrome already on the machine. It is a development tool, not a test framework, and it is not run by `npm test`.

Approved by the repository owner on 2026-11-26 (`CLAUDE.md` §17 question 12).

## What it needs

1. Node 24.20.0 and Google Chrome.
2. A backend `.env` in `Backend/backend` with `ADMIN_EMAIL`, `ADMIN_PASSWORD` and `DEMO_USER_PASSWORD`. The script reads them and never prints them.
3. A database that has been migrated and seeded with `npm run db:seed` and `npm run db:seed:demo` (the fictional demo staff, customers, carriers, agents and, since Phase 3, the demo shipments such as `FMS-SEA-2610-0041` are used by name).
4. Both apps running, ideally as production builds:
   - backend: `npm run build`, then `npm run start:prod` in `Backend/backend` (port 3001);
   - frontend: `npm run build`, then `npm run start` in `Frontend/frontend` (port 3000).

## Running it

From `Frontend/frontend`:

```
npm run check:browser
# or, choosing where screenshots go:
node scripts/browser-checks.mjs C:\path\to\output
```

Each check prints `PASS` or `FAIL`, followed by a total and the screenshot folder (by default `freight-browser-checks` in the system temporary folder). The process exits with code 1 if any check fails. Read the screenshots: a check can pass while a page looks wrong.

Optional environment variables:

| Variable | Default | Use |
|---|---|---|
| `CHROME_PATH` | `C:/Program Files/Google/Chrome/Application/chrome.exe` | Chrome elsewhere, or on macOS/Linux |
| `CHROME_DEBUG_PORT` | `9333` | Another free port for DevTools |
| `APP_URL` | `http://localhost:3000` | Frontend address |

## What it covers (70 checks)

- The 22 Phase 2 checks first run on 2026-11-20: sign-in redirect; creating, validating, editing, sending, accepting and converting a quotation; confirming a booking; the credit-limit warning for Sales and the override for Admin; Finance's view-only access; demo and live badges; cancelled bookings; the customer's quotation link; carrier details on conversion; credit approval requested by Sales, approved by Finance and rejected by Management; the New booking page; the not-found page; no sideways scrolling at 390 px.
- 4 checks for the repository owner's 2026-11-26 decisions: an on-hold customer's quotation explains the block, offers no conversion, and the customer is left out of the new quotation and booking forms; archiving is refused and names the open work; Admin changes a tax rate in Settings (and the original value is put back); other roles cannot see or change tax settings.
- 10 checks for Phase 3 (2026-11-26): the live shipment list and view counts; a seeded shipment with its booking and customs summary; creating a shipment from a confirmed booking; departure through a status change; a delay revising the ETA and its resolution; containers in ISO format; arrival and delivery (delivered is final); a standalone clearing job; Sales view-only; no sideways scrolling at 390 px.

- 1 check added on 2026-11-26 (late evening, Phase 3 audit): the customer page's "View shipments" link opens that customer's shipments only. The delay check also records, shows and updates delay notes and severity.
- 13 checks for the buyer demonstration (2026-11-26 evening), one connected workflow on the quotation and booking created at the start of the run: the Customers page opens a customer; the converted quotation is booked and its booking confirmed; Operations creates a shipment from that booking; edits its details; records a milestone (which sets the departure); records a delay that revises the ETA; records a documentation issue and an action taken; adds a container; moves it to in transit and arrived; checks the customs summary and history; the booking lists the shipment and refuses cancellation; delivery needs a delivery time and then succeeds; and the main pages load without errors and show the correct "Live data" or "Demo data" badge.

- 12 checks for Phase 4A (2026-12-01): Operations creates a carrier on the New partner page (the type is required); a deactivated carrier keeps its booking but is not offered on the New booking page; archiving is refused and the refusal names the booking; only an administrator restores an archived partner; Sales views partners without actions; an administrator invites a staff member and gets a one-time link; the invited person sets a password from the link (the token leaves the address bar), is signed in, and the link then refuses reuse; Management manages staff but cannot tick the Administrator role or change an administrator's account, and Sales has no access; the partner and staff pages fit a 390 px screen; the last check's badge list now includes `/agents` and `/users`. Total: 62.

- 8 checks for Phase 4B (2026-12-03): Finance creates a draft invoice from a shipment page, adds a line (an empty description is refused), saves it and issues it with the due date from the customer's terms; over the credit limit, stopping needs a reason and keeps the draft, and proceeding issues it, both decisions listed; Finance records a bank transfer that pays the invoice in full (the form shows its error summary first); a bounced cheque makes its invoice owed again; a credit note reduces what is owed; Operations opens a cargo claim with the carrier from the shipment page, archiving that carrier is refused and names the dispute, and Management resolves it on the Disputes page; Operations views invoices without actions or payments, and Sales has no finance access; the finance pages fit a 390 px screen. The badge list adds the finance pages and `/expenses` (still demo). Total: 70.

The browser's profile is kept in the output folder, so use a new folder for each run (a reused one keeps the last run's sign-in and fails the first check).

On 2026-11-26 the first Phase 3 run used the `*_test` database (emptied and seeded like a development database) so that the development database was not written to.

## Limitations

- **It writes to the database the backend is connected to.** Every run creates fictional customers, quotations, bookings and credit checks; nothing is deleted. Use a development database, never production. The tax check changes one charge type's rate and then restores it; if the run is interrupted between the two, put the value back in Settings › Tax settings.
- Chrome only (headless). No Safari, Firefox or screen-reader coverage.
- It relies on visible text, field ids and button labels, so wording changes in the UI may need matching changes in the script.
- It depends on the fictional seed data (for example "Baobab Crest Traders Ltd", "Indigo Ocean Lines", `b.otieno@freight-demo.example`) and on the seeded permission matrix.
- Checks run in order and share state (for example, the quotation created early on is reused later), so a failure can cause later failures.
- It is not part of CI (there is no CI).
