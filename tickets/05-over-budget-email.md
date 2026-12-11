---
id: 05
status: done
model: sonnet
depends_on: [02, 04]
max_attempts: 3
files:
  - src/server/budgets-client.server.ts
  - src/server/budgets.server.ts
  - src/server/transactions.functions.ts
  - src/server/imports.functions.ts
  - src/server/receipts.functions.ts
  - src/server/categorization.functions.ts
  - messages/en.json
  - tests/budgets-alerts.test.ts
  - tests/e2e/budgets-alerts.spec.ts
read:
  - CLAUDE.md
  - budgets-service/CONTRACT.md
  - src/server/email.ts
  - src/server/compliance.server.ts
  - src/lib/money.ts
  - src/routes/test-emails.ts
  - tests/e2e/fixtures.ts
  - tests/e2e/transactions-crud.spec.ts
  - tests/compliance.test.ts
---
## Goal
When spending pushes a budget over its limit, the user gets one email — at most one per budget per calendar month.

## Context
Follow CLAUDE.md. Python decides and dedupes (`POST …/budgets/evaluate`, CONTRACT.md); Node only triggers the check and sends.

Existing from tickets 03–04: `budgetsClient` and `BudgetsUnavailableError` in `src/server/budgets-client.server.ts`; `currentBudgetMonth()`, `loadBudgetSnapshot(userId, month)` in `src/server/budgets.server.ts`; `setBudgetsOutage(userId, on)` and `POST /test-budgets-outage?on=1|0` for tests.

`checkBudgetAlerts(userId)`: load snapshot → `evaluate` → for each returned alert send one email through `sendEmail` to the user's `email` (skip silently when null), subject/body from Paraglide messages with category name, limit, spent (`formatMinor`) and month. It never throws. `queueBudgetAlertCheck(userId)` calls it without awaiting, logs failures with ids only (pattern: the `void sendEmail(...).catch(...)` in `compliance.server.ts`).

Call `queueBudgetAlertCheck(userId)` once after each successful spending change, never inside a DB transaction and never before the write commits:
- `transactions.functions.ts`: create, update
- `imports.functions.ts`: after the batch insert
- `receipts.functions.ts`: after the transaction insert
- `categorization.functions.ts`: after each recategorization update

Do not trigger on budget create or limit edit. A saved transaction must return exactly as before, whether the service is up or down.

Unit tests (`tests/budgets-alerts.test.ts`, mock the client module): one email per alert; none without an email on file; never throws when the client throws. E2E (`tests/e2e/budgets-alerts.spec.ts`, user email is `${username}@example.com`, read `/test-emails?to=` with `expect.poll`): expense crossing the limit → exactly one email naming the category; a second expense → still one; income → none; outage on → transaction still saves; outage off + next expense → one email.

## Interface
- `budgetsClient.evaluate(userId, snapshot)` → `{ alerts: { budget_id; category_id; month; limit_minor; spent_minor }[] }`
- `checkBudgetAlerts(userId: string): Promise<void>`, `queueBudgetAlertCheck(userId: string): void` in `src/server/budgets.server.ts`
- Messages `email_budget_over_subject` (`{category}`), `email_budget_over_body` (`{category, limit, spent, month}`)

## Checks (run in order — cheapest first)
1. `pnpm run lint`
2. `pnpm run build`
3. `pnpm exec vitest run tests/budgets-alerts.test.ts`
4. `pnpm exec playwright test tests/e2e/budgets-alerts.spec.ts tests/e2e/transactions-crud.spec.ts`
5. `pnpm run check`

## Done when
- All checks exit 0.
- Two over-limit expenses in one month produce exactly one captured email.

## Not included
- Retry of failed sends; HTML emails; notification settings.
- Triggers on transaction delete or category delete.
- Any dedupe or over-limit logic in TypeScript.

## Handoff from 02
- `POST …/budgets/evaluate` takes the status body without `plan` (`{month, categories, transactions}`) and returns `{"alerts": [{budget_id, category_id, month, limit_minor, spent_minor}]}`; a repeat call returns `[]`.
- Always send the full `categories` list: an empty list prunes every budget of that user.
- `GET /v1/users/{id}/export` → `{"budgets": [...], "alerts": [...]}`; `DELETE /v1/users/{id}` and `DELETE /v1/users/{id}/budgets?category_id=…` return 204 and are idempotent; the latter returns 422 `validation_error` with no `category_id`.
- Deleting a single budget keeps its alert history (no second email that month after delete + recreate).

## Handoff from 04
- `budgets-client.server.ts` now has a generic `request(method, path, userId, body?)` that handles 204; add `evaluate` on top of it. `setBudgetsOutage(userId, on)` keeps its per-user set on `globalThis`, and every client call for that user throws `BudgetsUnavailableError` while on.
- Outage route for E2E: `POST /test-budgets-outage?on=1|0` (TEST_MODE only, signed-in user).
- Server functions return `{ ok: true } | { ok: false; code; limit? }`; query key `["budgets"]`.
- In E2E, expense dates use today's UTC date; subcategory options in the transaction form are indented, so select them by option value (see `tests/e2e/budgets.spec.ts` helpers).
- Run every `pnpm` command with `TZ=UTC`.
