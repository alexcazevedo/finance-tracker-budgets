---
id: 07
status: done
model: sonnet
depends_on: [06]
max_attempts: 3
files:
  - tests/e2e/budgets-demo.spec.ts
read:
  - CLAUDE.md
  - PRODUCT.md
  - TASK.md
  - tests/e2e/fixtures.ts
  - tests/e2e/budgets.spec.ts
  - tests/e2e/budgets-alerts.spec.ts
  - tests/e2e/transactions-crud.spec.ts
---
## Goal
Prove PRODUCT.md's Success demo end to end as one executable spec, with the whole repository green.

## Context
Everything is built (tickets 01–06). This ticket adds one Playwright spec and runs every check; it changes no product code. If a check fails because of a product defect, report it precisely (file, symptom, suspected ticket) instead of patching around it in the test.

The spec (`tests/e2e/budgets-demo.spec.ts`), one test, using the `signedInUser` fixture (seeded categories include parent "Groceries" with subcategory "Vegetables"; the user's email is `${username}@example.com`):
1. Open `/budgets` from the main navigation.
2. Add a budget on "Groceries" with limit 100.00.
3. Record an expense of 150.00 categorized as "Vegetables" (follow `transactions-crud.spec.ts`).
4. Back on `/budgets`: the Groceries row (`budget-row`) shows limit 100.00, spent 150.00 (`budget-spent`), left as over by 50.00 (`budget-left`) and the words "Over budget" (`budget-status`).
5. `GET /test-emails?to=<email>` (poll with `expect.poll`) returns exactly one over-budget email naming Groceries.
6. Record a second expense of 10.00 in "Vegetables": still exactly one such email.
7. Record an income of 500.00 in "Vegetables": spent still 160.00.

Also walk TASK.md's acceptance criteria and list, in the report, which spec or pytest covers each one; name any criterion with no coverage.

## Interface
none

## Checks (run in order — cheapest first)
1. `pnpm run lint`
2. `uv run --directory budgets-service ruff check .`
3. `uv run --directory budgets-service pytest -q`
4. `pnpm exec playwright test tests/e2e/budgets-demo.spec.ts`
5. `pnpm run check`

## Done when
- All checks exit 0.
- The report maps every TASK.md acceptance criterion to a passing test.

## Not included
- Product code changes, refactors, new features.
- Documentation and CI (ticket 08).

## Handoff from 06
- Export: JSON keys `budgets` and `budget_alerts`, files `budgets.csv` and `budget_alerts.csv`. With the budgets service down, `GET /api/export-data` answers 503 with a plain-text message (never a partial zip).
- `hardDeleteUser` deletes budgets in Python first; `sweepExpiredDeletions` now isolates each user and returns the count actually deleted.
- `checkBudgetAlerts` returns before calling the service when the user has no email on file, so the month's alert stays unclaimed.
- Current totals before this ticket: 24 pytest, 216 unit tests, 167 E2E — all green under `TZ=UTC`.
- Run every `pnpm` command with `TZ=UTC`.
