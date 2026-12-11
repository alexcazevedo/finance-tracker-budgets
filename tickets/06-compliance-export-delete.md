---
id: 06
status: done
model: opus
depends_on: [05]
max_attempts: 3
files:
  - src/server/budgets-client.server.ts
  - src/server/budgets.server.ts
  - src/server/compliance.server.ts
  - src/server/categories.functions.ts
  - messages/en.json
  - tests/compliance.test.ts
  - tests/budgets-compliance.test.ts
  - tests/e2e/budgets-compliance.spec.ts
read:
  - CLAUDE.md
  - budgets-service/CONTRACT.md
  - src/routes/api.export-data.ts
  - src/server/maintenance.server.ts
  - tests/e2e/compliance.spec.ts
  - tests/e2e/account-lifecycle.spec.ts
  - tests/e2e/fixtures.ts
---
## Goal
Budgets get the same data rights as the rest of the user's data: included in the export, erased on account deletion, and removed when their category is deleted.

## Context
Follow CLAUDE.md. Python holds budgets and alerts (CONTRACT.md: `GET /v1/users/{id}/export`, `DELETE /v1/users/{id}`, `DELETE /v1/users/{id}/budgets?category_id=…`). Existing: `budgetsClient`, `BudgetsUnavailableError`, `setBudgetsOutage(userId, on)` in `src/server/budgets-client.server.ts`; helpers in `src/server/budgets.server.ts`.

Rules (PRODUCT.md "Availability and compliance"):
- Export: `collectUserExport` / `buildExportZip` add budgets and budget alerts in the same form as the other tables. If the budgets service cannot be reached the export fails — never a silent omission.
- Hard delete: `hardDeleteUser` deletes the user's budgets in Python first, before any Postgres row is removed. If that call fails, throw and delete nothing, so the existing sweep retries later. Confirm from `sweepExpiredDeletions` that one user's failure does not stop the others; keep that behaviour.
- Category delete: after `deleteCategory` succeeds, remove the budgets of all deleted category ids. Best-effort: a failure is logged (ids only) and never fails the category deletion; the service self-heals on the next snapshot.
- If the account-deleted email body lists deleted data, mention budgets.

Existing unit tests in `tests/compliance.test.ts` run without a Python process: mock `budgets-client.server` there (`vi.mock`) with benign fakes and keep every existing assertion.

New unit tests (`tests/budgets-compliance.test.ts`): export contains budgets and alerts; export rejects when the client throws; hard delete calls Python delete before DB deletes; a Python failure leaves the user row intact. E2E (`tests/e2e/budgets-compliance.spec.ts`): downloaded export contains the created budget; deleting a category removes its budget from `/budgets`; with outage on, export fails and category deletion still succeeds.

## Interface
- `budgetsClient.exportUser(userId)`, `budgetsClient.deleteUser(userId)`, `budgetsClient.deleteForCategories(userId, categoryIds: string[])`
- `exportBudgetsForUser(userId)` (throws when unavailable), `deleteBudgetsForUser(userId)` (throws), `deleteBudgetsForCategories(userId, categoryIds)` (never throws) in `src/server/budgets.server.ts`
- Export entries named `budgets` and `budget_alerts`

## Checks (run in order — cheapest first)
1. `pnpm run lint`
2. `pnpm run build`
3. `pnpm exec vitest run tests/compliance.test.ts tests/budgets-compliance.test.ts`
4. `pnpm exec playwright test tests/e2e/budgets-compliance.spec.ts tests/e2e/compliance.spec.ts tests/e2e/account-lifecycle.spec.ts tests/e2e/categories.spec.ts`
5. `pnpm run check`

## Done when
- All checks exit 0.
- A user whose budgets cannot be deleted is not hard-deleted, and is on the next sweep once the service is back.

## Not included
- Audit logging beyond what compliance code already does.
- Soft-delete or retention windows for budgets.
- Changing the export format of existing tables.

## Handoff from 05
- `checkBudgetAlerts(userId)` and `queueBudgetAlertCheck(userId)` live in `src/server/budgets.server.ts`; `budgetsClient.evaluate(userId, {month, categories, transactions})` returns `{alerts}`.
- `budgets-client.server.ts` has a generic `request(method, path, userId, body?)` that handles 204 — build `exportUser`, `deleteUser`, `deleteForCategories` on it. Note `DELETE /v1/users/{id}` has no `/budgets` suffix and delete-by-category passes repeated `category_id` query params.
- `setBudgetsOutage(userId, on)` / `POST /test-budgets-outage?on=1|0` make every client call for that user throw `BudgetsUnavailableError` (use it for the "export fails, category delete still succeeds" E2E).
- Emails go to `users.email`; `/test-emails?to=${username}@example.com` returns them. Deleting transactions or categories triggers no alert check.
- Unit-test gotcha: a `vi.fn()` mock that rejects made a "never throws" test fail spuriously; use a plain function-backed mock.
- Run every `pnpm` command with `TZ=UTC`.
