# Budgets service

A small Python service that owns the monthly category budget rules and
storage. The Node app (the repository root) is its only caller.

- Python 3.13, FastAPI, SQLite, pytest, managed with `uv`.
- Listens on `127.0.0.1:8765`. It is never exposed publicly.
- HTTP contract: [CONTRACT.md](CONTRACT.md). This is the source of truth.

## Why Python

The take-home assignment asked for Python instead of Node.js, while the
repository is a TypeScript app. This service is the smallest seam that honours
both without rewriting or breaking the existing app.

## Division of responsibility

- The Node app keeps the UI, sign-in, its database and email. It identifies the
  user and forwards requests to this service.
- The Node app sends alert emails through its existing email helper.
- This service never touches the Node database. It stores ids and numbers only,
  never category names, descriptions or emails.
- Every route except `GET /health` requires the header
  `X-Budgets-Secret: <shared secret>`.

## Run

Requires `uv` on PATH.

```bash
# terminal 1, from the repository root
pnpm run budgets:dev

# terminal 2
pnpm run dev
```

Without the service running, the Budgets page shows "temporarily
unavailable"; see Trade-offs for the two other effects (export, account
deletion).

## Test

```bash
pnpm run test:budgets   # pytest
pnpm run check          # includes pytest; Playwright starts the Python service itself
```

Requires `uv` on PATH.

## Configuration

Python service (environment):

| variable | default | meaning |
|---|---|---|
| `BUDGETS_SERVICE_SECRET` | `dev-budgets-secret` | shared secret |
| `BUDGETS_DB_PATH` | `data/budgets.db` (relative to cwd) | SQLite file, or `:memory:` |
| `BUDGETS_FREE_MAX` | `3` | budgets allowed on the free plan |
| `BUDGETS_ENV` | unset | `production` makes the secret mandatory (set in the Docker image) |

Node app (see `.env.example`):

| variable | meaning |
|---|---|
| `BUDGETS_SERVICE_URL` | base URL of this service, for example `http://127.0.0.1:8765` |
| `BUDGETS_SERVICE_SECRET` | must match the service's secret |

## Design notes

- Money is integer minor units (`*_minor`). No floats.
- Expenses are negative amounts. Income and refunds never reduce spent.
- "Over" means spent is strictly greater than the limit.
- One budget per category. A budget on a parent includes all its descendants.
- The over-budget check runs only after spending changes: a transaction added,
  edited, imported, scanned or recategorized, a category moved under another
  parent, or a category deleted with its transactions reassigned. It does not
  run when a budget is created or its limit is edited.
- Checks are coalesced per user: one runs at a time, and a burst of writes
  (an import, a bulk recategorization) costs two checks, not one per row.
- Alerts are at most one per budget per calendar month. The alert is claimed
  before the caller sends the email. If the provider refuses the message, the
  caller releases the claim and the next spending change tries again.
- Alert emails go only to a verified address. Until then nothing is claimed,
  so the alert is sent on the first spending change after verification.
- The status and create routes first delete that user's budgets and alert
  history whose category no longer exists (self-healing prune). The background
  evaluate route does not, because its snapshot can be stale.
- One process-wide SQLite connection, guarded by a lock. A file path and
  `:memory:` behave the same.
- Monthly reset is proven by pytest with an explicit `month` input, and by an
  E2E test where an expense dated last month does not count toward this month.

## Trade-offs

- Two data stores, so there are no foreign keys. This is compensated by
  explicit delete calls from the Node app and by the self-healing prune.
- "Current month" uses the server's UTC date, while transaction dates are the
  user's calendar dates. Near a month boundary, a user far from UTC can
  record an expense for the month that has just ended on the server; it is
  not checked, so that month's alert is not sent.
- A refused email is retried on the next spending change, not on a timer. If
  delivery is uncertain (provider 5xx, network error), or the Node process
  dies or times out between claiming and sending, that alert is lost for the
  month. "Never more than one email" was chosen over "never miss one".
- With the service down, the data export answers `503` rather than a partial
  archive.
- Account deletion waits for the user's budgets to be deleted. The hourly
  sweep retries it.

## Docker

```bash
docker build -t budgets-service budgets-service
docker run -e BUDGETS_SERVICE_SECRET=<secret> -v budgets-data:/data budgets-service
```

The image runs as a non-root user, keeps the SQLite file in the `/data`
volume, and refuses to start without a non-default `BUDGETS_SERVICE_SECRET`.
In production the Node app likewise refuses to boot without
`BUDGETS_SERVICE_URL` and a non-default `BUDGETS_SERVICE_SECRET`. CI builds and
publishes it next to the app image on merges to `main`. Point the Node app at
it with `BUDGETS_SERVICE_URL` and the same secret, on a private network only.

## Known gaps

- No deployment is wired, as for the Node app. One SQLite file on one volume
  means a single instance; running several needs a shared database instead.
- Two data stores, so no foreign keys (see Trade-offs).
- No timer retries a failed alert email (see Trade-offs).
- "Current month" uses the server's UTC date.
