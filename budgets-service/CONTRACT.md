# Budgets service — HTTP contract

The single source of truth for the interface between the Node app (caller)
and the Python budgets service (owner of all budget rules and storage).
Both sides are built and tested against this file.

## Ground rules

- JSON over HTTP on `127.0.0.1:8765`. The service is never exposed publicly.
- Every route except `GET /health` requires the header
  `X-Budgets-Secret: <shared secret>`. Missing or wrong → `401`
  `{"code":"unauthorized"}`. Compare in constant time.
- The Node app is the only caller and is trusted for identity: it has already
  authenticated the user and passes `user_id` in the path.
- Money is always integer minor units (`*_minor`). No floats anywhere.
- Expenses are negative `amount_minor`; income and refunds are positive.
- `month` is `YYYY-MM` (UTC calendar month), chosen by the caller.
- The service stores ids and numbers only — never category names,
  descriptions or emails. Logs carry ids and counts only.
- Errors: `{"code": "<machine_code>", "message": "<english>", ...extra}`.
  Validation failures → `422` `{"code":"validation_error", ...}`.

## Configuration (environment)

| variable | default | meaning |
|---|---|---|
| `BUDGETS_SERVICE_SECRET` | `dev-budgets-secret` | shared secret |
| `BUDGETS_ENV` | unset | `production` makes a real secret mandatory: the service refuses to start when it is unset or the default |
| `BUDGETS_DB_PATH` | `data/budgets.db` (relative to cwd) | SQLite file, or `:memory:` |
| `BUDGETS_FREE_MAX` | `3` | budgets allowed on the free plan |

## Shared shapes

```
CategoryRef   = { "id": str, "parent_id": str | null }
TxnRef        = { "category_id": str, "amount_minor": int, "date": "YYYY-MM-DD" }
Snapshot      = { "month": "YYYY-MM", "categories": [CategoryRef], "transactions": [TxnRef] }
Budget        = { "id": str, "category_id": str, "limit_minor": int,
                  "created_at": iso8601, "updated_at": iso8601 }
BudgetStatus  = Budget + { "spent_minor": int, "left_minor": int, "over": bool }
```

`categories` is always the user's complete category list. `transactions` is
the user's categorized transactions; the service itself keeps only those dated
inside `month` and with `amount_minor < 0`.

## Rules the service owns

- `spent_minor` = sum of `-amount_minor` over transactions with
  `amount_minor < 0`, dated in `month`, whose category is the budget's category
  or any descendant of it (any depth; cycle-safe).
- `left_minor = limit_minor - spent_minor` (negative when over).
- `over = spent_minor > limit_minor` (strictly greater).
- One budget per `(user_id, category_id)`.
- Free plan may hold at most `BUDGETS_FREE_MAX` budgets; only creation is
  blocked. Existing budgets above the cap stay readable, editable, removable.
- Self-healing: `status` and create first delete this user's budgets and alert
  history whose `category_id` is not in the `categories` they receive.
  `evaluate` does not (see that route).
- Alerts: at most one per `(user_id, category_id, month)`, even if the budget
  is deleted and recreated or the limit is raised and crossed again.

## Routes

### `GET /health`
`200 {"status":"ok"}`. No secret.

### `POST /v1/users/{user_id}/budgets/status`
Body: `Snapshot + { "plan": "free" | "pro" }`

`200`:
```
{ "month": "YYYY-MM", "plan": "free" | "pro",
  "max_budgets": int | null,        // null = unlimited
  "can_add": bool,                  // false when the free cap is reached
  "budgets": [BudgetStatus] }       // oldest first
```

### `POST /v1/users/{user_id}/budgets`
Body: `{ "category_id": str, "limit_minor": int, "plan": "free"|"pro", "categories": [CategoryRef] }`

- `201` → `Budget`
- `404 {"code":"category_not_found"}` — `category_id` not in `categories`
- `409 {"code":"budget_exists"}` — category already has a budget
- `403 {"code":"budget_limit_reached","limit":3}` — free cap reached
- `422` — `limit_minor` not an integer in `1..1_000_000_000_000`

### `PATCH /v1/users/{user_id}/budgets/{budget_id}`
Body: `{ "limit_minor": int }` → `200 Budget`; `404 {"code":"budget_not_found"}`; `422`.

### `DELETE /v1/users/{user_id}/budgets/{budget_id}`
`204`; `404 {"code":"budget_not_found"}`. Alert history is kept.

### `POST /v1/users/{user_id}/budgets/evaluate`
Body: `Snapshot`. Finds budgets that are over in `month`, atomically records an
alert for each one that has none yet for that month, and returns only the
newly recorded ones. Calling it again returns an empty list.

`200`:
```
{ "alerts": [ { "budget_id": str, "category_id": str, "month": "YYYY-MM",
                "limit_minor": int, "spent_minor": int } ] }
```

This route never prunes: it runs in the background and its snapshot can be
older than a budget the user has just created. Budgets whose category is
missing from the snapshot are skipped.

An alert is claimed before the caller sends the email, so two concurrent
checks can never both send. If the email provider refuses the message, the
caller gives the claim back with the route below and the next evaluate returns
the alert again. After an uncertain failure (provider 5xx, network error) the
caller keeps the claim, because the message may have been accepted.

### `DELETE /v1/users/{user_id}/alerts?category_id=…&month=YYYY-MM`
Releases the alert claim for that category and month. Idempotent: `204`
whether or not a claim existed. `422` for a malformed `month`.

What remains at-most-once: if the caller dies or times out between claiming
and sending, the send fails in an uncertain way, or the release call itself
fails, that alert is not sent this month. "Never more than one email" wins
over "never miss one".

### `GET /v1/users/{user_id}/export`
`200`:
```
{ "budgets": [Budget],
  "alerts": [ { "category_id": str, "month": "YYYY-MM", "limit_minor": int,
                "spent_minor": int, "created_at": iso8601 } ] }
```

### `DELETE /v1/users/{user_id}`
Deletes all budgets and alerts of the user. Idempotent. `204`.

### `DELETE /v1/users/{user_id}/budgets?category_id=a&category_id=b`
Deletes the budgets and alerts of those categories. Idempotent. `204`.
At least one `category_id` is required (`422` otherwise).

## Storage (SQLite)

```sql
CREATE TABLE IF NOT EXISTS budgets (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  category_id TEXT NOT NULL,
  limit_minor INTEGER NOT NULL CHECK (limit_minor > 0),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (user_id, category_id)
);
CREATE TABLE IF NOT EXISTS budget_alerts (
  user_id TEXT NOT NULL,
  category_id TEXT NOT NULL,
  month TEXT NOT NULL,
  budget_id TEXT NOT NULL,
  limit_minor INTEGER NOT NULL,
  spent_minor INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (user_id, category_id, month)
);
```

One process-wide `sqlite3` connection (`check_same_thread=False`) guarded by
a lock, so a file path and `:memory:` behave the same.
