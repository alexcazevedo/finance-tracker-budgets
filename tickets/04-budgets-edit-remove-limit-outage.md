---
id: 04
status: done
model: sonnet
depends_on: [03]
max_attempts: 3
files:
  - src/server/budgets-client.server.ts
  - src/server/budgets.server.ts
  - src/server/budgets.functions.ts
  - src/routes/_authed/budgets.tsx
  - src/routes/test-budgets-outage.ts
  - src/routeTree.gen.ts
  - messages/en.json
  - tests/budgets-client.test.ts
  - tests/e2e/budgets.spec.ts
read:
  - DESIGN.md
  - CLAUDE.md
  - budgets-service/CONTRACT.md
  - src/routes/_authed/categories.tsx
  - src/routes/_authed/accounts.tsx
  - src/routes/test-set-plan.ts
  - tests/e2e/fixtures.ts
  - tests/e2e/billing.spec.ts
---
## Goal
The user can change a budget's limit and remove a budget; a Free user is stopped at 3 budgets with a path to Billing; the page degrades cleanly when the budgets service is down.

## Context
Read DESIGN.md first; it binds every visual choice. Follow CLAUDE.md.

Ticket 03 delivered: `budgetsClient.status/create`, `BudgetsUnavailableError`, `BudgetsApiError { status; code; limit? }` in `src/server/budgets-client.server.ts`; `getBudgetsOverview`, `createBudgetForUser` in `src/server/budgets.server.ts`; server functions `getBudgets`, `createBudget`; page `src/routes/_authed/budgets.tsx` with query key `["budgets"]`, test ids `budget-row`, `budget-spent`, `budget-left`, `budget-status`, `budgets-usage`.

Python already serves `PATCH` and `DELETE …/budgets/{id}` and returns `403 {"code":"budget_limit_reached","limit":3}` on create (see CONTRACT.md). The cap is enforced by Python; Node only maps the code to a localized message (`m.budget_limit_reached({ limit })`), like `account_limit_reached` in `accounts.tsx`. `canAdd` and `maxBudgets` from the overview drive the notice, the usage line and the disabled "Add budget" button.

Outage: `getBudgetsOverview` already returns `{ ok: false, code: "budgets_unavailable" }`; render the "temporarily unavailable" state with a "Try again" button that refetches. For E2E add a TEST_MODE-only route (same gating as `test-set-plan.ts`) that flips a per-user in-memory flag in the client so every call for that user throws `BudgetsUnavailableError`.

Removal asks first with the existing `AlertDialog`.

E2E additions: edit limit changes left and clears "Over budget"; remove a budget; Free user with 3 budgets sees the notice with a link to `/billing`, add is disabled, a forced create returns the limit error; after `/test-set-plan?plan=pro` a 4th can be added; outage on → unavailable state, other pages still work; outage off + "Try again" → list returns.

## Interface
- `budgetsClient.updateLimit(userId, budgetId, limitMinor)`, `budgetsClient.remove(userId, budgetId)`, `setBudgetsOutage(userId: string, on: boolean): void`
- `updateBudgetLimitForUser(userId, { id, limitMinor })`, `deleteBudgetForUser(userId, id)` in `budgets.server.ts`
- Server functions `updateBudget`, `deleteBudget` (POST)
- Route `POST /test-budgets-outage?on=1|0` (TEST_MODE only, signed-in user)
- Message `budget_limit_reached` (`{limit}`)
- Test ids: `edit-budget`, `delete-budget`, `budgets-limit-notice`, `budgets-unavailable`

## Checks (run in order — cheapest first)
1. `pnpm run lint`
2. `bash .comb/ui-lint.sh src/routes/_authed/budgets.tsx`
3. `pnpm run build`
4. `pnpm exec playwright test tests/e2e/budgets.spec.ts`
5. `pnpm run check`

## Done when
- All checks exit 0.
- Render looked at for the limit notice and the unavailable state; findings fixed.

## Not included
- Emails (05), export/deletion (06).
- Any cap or spent logic in TypeScript.
- Changes to the Billing page.

## Handoff from 03
- Query key `["budgets"]`. Test ids present: `budget-row`, `budget-spent`, `budget-left`, `budget-status`, `budgets-usage`.
- `createBudget` returns `{ ok: true } | { ok: false; code; limit? }`; it does not throw on API errors. Keep `updateBudget` / `deleteBudget` in the same shape.
- `getBudgets` returns `{ ok: false, code: "budgets_unavailable" }` when the service is down; the page already renders a minimal unavailable text plus "Try again" — finish it per DESIGN.md and add the `budgets-unavailable` test id.
- When the cap is reached "Add budget" is currently only disabled; the notice with the Billing link is yours.
- `budgets-client.server.ts` has a private `post()` helper only: add PATCH/DELETE support there. In E2E, expense dates use today's UTC date; subcategory options in the transaction form are indented, so select them by option value.
- Run every `pnpm` command with `TZ=UTC`.
