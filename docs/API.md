# Business Manager API

Base URL for local development is `http://localhost:5000/api`. Send JSON with `Content-Type: application/json`. All endpoints return an envelope with `success`, `message`, and `data`.

| Method | Path | Input | Success |
| --- | --- | --- | --- |
| GET | `/health` | None | 200 with null data |
| POST | `/auth/register` | `name`, `phone`, `password` | 201 with `data.user` and `data.token` |
| POST | `/auth/login` | `phone`, `password` | 200 with `data.user` and `data.token` |
| GET | `/auth/me` | `Authorization: Bearer <token>` | 200 with the user in `data` |

User fields are `id`, `name`, `phone`, `role`, and `isActive`. Registration creates an active account with the `user` role. Phone numbers contain 10 to 15 digits and can begin with a plus sign, which is removed before storage and lookup. Use the same digits each time. Registration requires a password of at least 8 characters and at most 72 UTF-8 bytes. Tokens expire after seven days. The app signs out by clearing its locally saved token.

Invalid fields return 422 with `{ field, message }` entries in `data`. A duplicate phone returns 409. Invalid credentials or an invalid session return 401. Repeated login and registration attempts from one IP may return 429.

## Businesses and drawers

Send a bearer token with every request. `GET /businesses` returns the signed-in user's memberships and available drawer totals. `POST /businesses` accepts a name and creates the owner membership, default drawers and default categories atomically. `PUT /businesses/:businessId` accepts a name and requires ownership.

Under `/businesses/:businessId/drawers`, use GET and POST for the collection and GET, PUT and DELETE for `/:drawerId`. Writes accept `name`, `type` (`cash`, `bank`, or `upi`) and optional integer paise `openingBalance`. Owner and manager can create and update. Owner can soft-delete. Staff can see drawer names and types for entry creation. Read balances are calculated from the non-deleted ledger entries.

## Categories, transactions, and transfers

All paths in this section are under `/businesses/:businessId`.

- `GET /categories` supports an optional `type` filter. Owners can create, rename and soft-delete categories through POST, PUT and DELETE. Category type is fixed after creation.
- `GET /transactions` supports `type`, `drawerId` (either side of a transfer), `categoryId`, `from`, `to`, `page`, and `limit`. The response data contains `items`, `total`, `page`, and `limit`. Date-only bounds include the full day in India time.
- `POST /transactions` and `PUT /transactions/:transactionId` accept `type`, positive integer paise `amount`, `drawerId`, `categoryId` for income/expense or `toDrawerId` for transfers, `date`, and optional `note`. Dates may use YYYY-MM-DD or an ISO timestamp with an offset. `POST /transfers` uses the same transfer body with the type inferred.
- `GET /transactions/:transactionId` loads an entry. `DELETE /transactions/:transactionId` soft-deletes it. Only owners and managers can edit or delete entries. Staff can create income and expense, view their own entries, and enter only today or the previous two calendar days in India time.
- An edit can keep a previously linked archived drawer or category. New entries and newly selected references require active records in the same business.

## Reports

Owner and manager can call `GET /businesses/:businessId/reports/summary` and `GET /businesses/:businessId/reports/by-category`. Both support `period=day|week|month|year` (default month) and an optional YYYY-MM-DD `date` (default today in India). A calendar week starts Monday. `period=week&rolling=true` covers the anchor day and the six days before it.

The summary returns the period bounds, income, expense, profit, and sorted date buckets. A year has monthly buckets. Other periods have daily buckets. The category report returns the bounds and `items` sorted by amount. Totals use integer paise and exclude transfers and soft-deleted entries.

## Members

Only the owner can use `/businesses/:businessId/members`. GET lists active memberships, including the owner. POST adds an existing active account using its `phone` and a `role` of `manager` or `staff`. PUT `/:memberId` changes the role and DELETE `/:memberId` deactivates the membership. Adding a previously removed account restores its membership. The owner membership is fixed.

## Platform administration

Only active accounts with the platform `admin` role can call these endpoints.

| Method | Path | Query or body |
| --- | --- | --- |
| GET | `/admin/users` | `q` (name or phone), `page`, `limit` |
| GET | `/admin/businesses` | `q` (business name), `page`, `limit` |
| GET | `/admin/transactions` | `q` (business name or note), `businessId`, `type`, `from`, `to`, `page`, `limit` |
| GET | `/admin/stats` | `period` (default month), optional `businessId` |
| PATCH | `/admin/users/:userId/block` | JSON boolean `blocked` |

The three list routes return `items`, `total`, `page`, and `limit`. Stats include registered and active account counts, business and entry counts, and a dated financial summary. Blocking is reversible and applies to regular user accounts. It disables login and authenticated requests while the account is blocked.

## Harvesting Management

Business owners enable Harvesting through `PUT /api/businesses/:businessId/work-settings` with `enabled: true`, `defaultCalculationType`, and `harvestingEnabled: true`. Managers and owners can use the harvesting routes. Only owners can cancel work and reverse payments. Platform admins can view harvesting data through the existing admin authentication.

Business routes below are relative to `/api/businesses/:businessId/harvesting`.

| Method | Path | Purpose |
| --- | --- | --- |
| GET, POST | `/machines` | List and add business machines |
| PUT | `/machines/:machineId` | Edit a machine or set its active status |
| GET | `/customers?q=&page=` | Search existing farmers in the business |
| GET | `/customers/:customerId?page=` | Current farmer balance and customer payment history across works |
| GET, POST | `/works` | Get a paginated report or open customer work |
| GET | `/works/:workId` | Get work plus paginated sessions and payments |
| PUT | `/works/:workId/status` | Start, pause, or cancel work |
| POST | `/works/:workId/entries` | Add a timed or direct-duration session |
| PUT, DELETE | `/works/:workId/entries/:entryId` | Edit or remove a session |
| GET, POST | `/works/:workId/invoice` | Render a finalized bill or finalize it |
| POST | `/works/:workId/payments` | Record a customer, agent, or wage payment |
| POST | `/works/:workId/payments/:paymentId/reverse` | Reverse a payment with a reason |
| GET, POST | `/expenses` | View or record paid machine expenses |

`GET /works` accepts `date` and `period=day|week|month`, or `from` and `to`. Filters are `machineId`, `customer`, `village`, `operator`, `agent`, `status`, and `paymentStatus`. The invoice GET accepts `language=en|te` and returns printable HTML. Admin APIs are `GET /api/admin/harvesting`, `GET /api/admin/harvesting/expenses`, and `GET /api/admin/works/:workId/invoice`. The first two require a `businessId`.

Work creation, session creation/edit, payments, and machine expense writes accept a stable `requestId`. Session edits also require the last `updatedAt` value. Send `date` as an India calendar date and use either ISO timestamps with time zones for both `startedAt` and `endedAt` or positive integer `minutes`. Timed overlap checks serialize against the machine. Direct duration has no clock range to reserve. Rates and charges use integer paise with half-up rounding per hourly session. Timed sessions contribute minutes, revenue, commission, and hourly wages to the dates actually worked. Fixed and daily wages are incurred on the session start date.

Customer receipts, outstanding balances, and invoice adjustments are apportioned by billed session amount across the machines on the work. Jobs without billable amounts use the primary machine. Receipts use the payment date and invoice adjustments use the issue date. Payment reversal follows the drawer ledger's existing void behavior and removes the original posting from its effective date. Reversed payments remain visible in the work and farmer histories.

On work creation, set `saveCustomerRate: true` to remember the hourly rate for that farmer. A new work can omit its rate and inherit the saved farmer rate, then the machine rate. Owners can send optional `billProfile` fields in Work Management settings. They are `address`, `proprietor`, `phone`, `devotionalHeading`, `acknowledgmentEn`, and `acknowledgmentTe`. The profile is copied when issuing a bill. Current balances are available on the work and farmer details endpoints.

Harvesting adds two business-scoped collections for machines and reusable farmers. It adds optional fields and indexes to `Business`, `Work`, `WorkEntry`, `WorkPayment`, and `Transaction`. Bills are snapshots stored with the work. Advances use the existing payment and drawer ledger, and are included in the snapshot without generating a second transaction. The app uses the same ledger to settle agent commission, operator wages, and paid expenses. Cancellation retains the original bill and requires any active work payments to be reversed first.

### Manual verification

1. Enable Harvesting in mobile Work Management settings as a business owner. Open **Works → Harvesting** and add a machine at ₹2,500/hour.
2. Add Farmer A, then add 10:00 AM–1:00 PM and 1:30–4:00 PM for the same date. Confirm 5h 30m and ₹13,750. Set a ₹200/hour commission on only the first session and confirm ₹600.
3. Add Farmer B on that machine. Try a timed entry that overlaps Farmer A's work, then save 4:00–6:00 PM. Confirm ₹5,000 and a combined 7h 30m and ₹18,750 in the daily machine report. Repeat the overlapping times on a second machine to verify the overlap guard is machine-specific.
4. Record an advance and one diesel expense. Finalize Farmer A's bill. Review English and Telugu, try the share sheet, then open the print dialog. On Android and in the admin browser, select **Save as PDF** to save a copy.
5. Record a later customer payment and reprint the bill. Confirm the original bill and issue-date balance are preserved, the live work balance has changed, and the later collection appears in the collection-date report. Reverse the later payment as owner and check the ledger.
6. Review the same records in **Admin → Works → Harvesting reports**. Disable the feature and re-enable it to confirm history remains. Verify a staff account and a separate business cannot view the first business's harvesting records.

The MongoDB HTTP integration suite uses the opt-in test database described in the backend README. Offline synchronization, a separate payroll engine, unpaid machine expense obligations, and transfers of customer credit across jobs are outside this implementation.
