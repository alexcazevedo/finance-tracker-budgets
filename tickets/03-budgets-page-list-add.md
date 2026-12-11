---
id: 03
status: done
model: sonnet
depends_on: [01]
max_attempts: 3
files:
  - src/server/env.ts
  - src/server/budgets-client.server.ts
  - src/server/budgets.server.ts
  - src/server/budgets.functions.ts
  - src/routes/_authed/budgets.tsx
  - src/routeTree.gen.ts
  - src/components/sidebar.tsx
  - messages/en.json
  - playwright.config.ts
  - package.json
  - tests/budgets-client.test.ts
  - tests/e2e/budgets.spec.ts
  - tests/e2e/sidebar.spec.ts
read:
  - DESIGN.md
  - CLAUDE.md
  - budgets-service/CONTRACT.md
  - src/routes/_authed/categories.tsx
  - src/server/categories.functions.ts
  - src/server/billing.server.ts
  - src/lib/money.ts
  - src/server/seed.ts
  - tests/e2e/fixtures.ts
  - tests/e2e/transactions-crud.spec.ts
---
## Goal
A signed-in user opens "Budgets" from the main navigation, adds a budget on a category, and sees limit, spent, left and an over-budget state.

## Context
Read DESIGN.md first; it binds every visual choice. Follow CLAUDE.md (server-function split, TanStack Query, Paraglide for every string).

Node is thin plumbing: all budget rules live in the Python service per `budgets-service/CONTRACT.md` (ticket 01: `GET /health`, `POST …/budgets/status`, `POST …/budgets`). Node identifies the user, loads the snapshot (all the user's categories as `{id,parent_id}`; categorized transactions dated in the current UTC month), gets the plan via `getEffectivePlan(userId)`, calls Python, then joins category name and colour for display. Never compute spent, left, over or the cap in TypeScript.

Client: `fetch` with header `X-Budgets-Secret`, 3 s timeout. Network error, timeout or 5xx → `BudgetsUnavailableError`; 4xx → `BudgetsApiError`. In production with no secret set, treat the service as unavailable (the app must still boot).

Page states to build now (DESIGN.md `## States`): list, empty, loading, no categories, add dialog with validation, over budget. Parse the limit with `parseAmountToMinor`; show money with `formatMinor` + `m.analytics_currency()`.

`pnpm run build` regenerates `src/routeTree.gen.ts`; run it before typecheck.

E2E (`tests/e2e/budgets.spec.ts`): nav link opens `/budgets`; empty state; add a budget on seeded "Groceries"; duplicate category is not offered; an expense in seeded subcategory "Vegetables" appears in the Groceries budget and pushes it to "Over budget"; an income does not reduce spent. One test saves `.comb/shots/budgets-390.png` and `.comb/shots/budgets-1440.png` via `page.screenshot`.

## Interface
- Env: `BUDGETS_SERVICE_URL` (default `http://127.0.0.1:8765`), `BUDGETS_SERVICE_SECRET` (default `dev-budgets-secret` outside production) → `env.budgets: { serviceUrl: string; secret: string | undefined }`
- `src/server/budgets-client.server.ts`: `BudgetsUnavailableError`, `BudgetsApiError { status; code; limit? }`, `budgetsClient.status(userId, body)`, `budgetsClient.create(userId, body)`
- `src/server/budgets.server.ts`: `currentBudgetMonth(now?: Date): string`, `loadBudgetSnapshot(userId, month)`, `getBudgetsOverview(userId)` → `{ ok: true; month; plan; maxBudgets: number | null; canAdd: boolean; budgets: BudgetView[]; categories } | { ok: false; code: "budgets_unavailable" }`, `createBudgetForUser(userId, { categoryId, limitMinor })`
- `BudgetView = { id; categoryId; categoryName; categoryColor; limitMinor; spentMinor; leftMinor; over }`
- `src/server/budgets.functions.ts`: `getBudgets` (GET), `createBudget` (POST)
- Route `/budgets`; query key `["budgets"]`; nav key `nav_budgets`; message prefix `budgets_`
- Test ids: `budget-row`, `budget-spent`, `budget-left`, `budget-status`, `budgets-usage`
- package.json scripts: `budgets:dev` (`uv run --project budgets-service uvicorn budgets_service.main:app --host 127.0.0.1 --port 8765`), `test:budgets` (`uv run --directory budgets-service pytest -q`); `check` runs `test:budgets` before `test:e2e`
- Playwright `webServer` becomes an array: the Python service first (`url: http://127.0.0.1:8765/health`, env `BUDGETS_DB_PATH=":memory:"`, `BUDGETS_SERVICE_SECRET="e2e-budgets-secret"`), then the existing Node server with `BUDGETS_SERVICE_URL` and the same secret added

## Checks (run in order — cheapest first)
1. `pnpm run lint`
2. `bash .comb/ui-lint.sh src/routes/_authed/budgets.tsx`
3. `pnpm run build`
4. `pnpm exec playwright test tests/e2e/budgets.spec.ts tests/e2e/sidebar.spec.ts`
5. `pnpm run check`

## Done when
- All checks exit 0.
- Render looked at (`.comb/shots/budgets-390.png`, `budgets-1440.png` opened); findings fixed.

## Not included
- Edit limit, remove budget, free-cap notice, unavailable state (ticket 04).
- Emails (05), export/deletion (06).
- New UI components, new tokens, new dependencies.

## Handoff from 01
- Run: `uv run --project budgets-service uvicorn budgets_service.main:app --host 127.0.0.1 --port 8765`.
- `budgets_service.main:app` is built lazily from env on first access (module `__getattr__`), so importing the module creates no DB file. Env: `BUDGETS_SERVICE_SECRET`, `BUDGETS_DB_PATH`, `BUDGETS_FREE_MAX`.
- `db.connect(path)` returns `(conn, lock)`; `rules.spent_minor` and `rules.descendants` take plain dicts. In `create_app`, `conn` and `lock` are closure variables; helpers `prune`, `_budget`, `_now` are inner/private to `main.py`. Route handlers must hold `lock` and commit.
- Errors: raise `ApiError(status, code, message, **extra)`; validation → 422 `{"code":"validation_error","message","fields":[...]}`.
- Create checks in order: 404 `category_not_found`, 409 `budget_exists`, 403 `budget_limit_reached`. An empty `categories` list prunes every budget of that user — always send the full list.
