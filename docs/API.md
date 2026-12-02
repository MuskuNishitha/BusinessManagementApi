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
