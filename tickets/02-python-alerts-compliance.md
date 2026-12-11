---
id: 02
status: done
model: sonnet
depends_on: [01]
max_attempts: 3
files:
  - budgets-service/src/budgets_service/**
  - budgets-service/tests/**
read:
  - budgets-service/CONTRACT.md
---
## Goal
The budgets service decides over-budget alerts with one-per-month dedupe and exposes export and deletion of a user's budget data.

## Context
`budgets-service/CONTRACT.md` is binding. Ticket 01 built the service: package `budgets_service` with `main.create_app(db_path, secret, free_max=3)`, pure rules in `rules.py` (`descendants`, `spent_minor`), SQLite in `db.py` with both tables (`budgets`, `budget_alerts`) already created, one shared connection behind a lock.

Add exactly these routes from the contract: `POST …/budgets/evaluate`, `GET /v1/users/{user_id}/export`, `DELETE /v1/users/{user_id}`, `DELETE /v1/users/{user_id}/budgets?category_id=…`.

`evaluate` must claim alerts atomically: `INSERT OR IGNORE` on the `(user_id, category_id, month)` primary key and return only rows actually inserted, so two concurrent calls never both return the same alert. It applies the self-healing prune first, like the other snapshot routes.

Tests (pytest): over budget → one alert, second call → none; not over → none; exactly at the limit → none; next month → alert again; limit raised then crossed again in the same month → none; budget deleted and recreated in the same month → none; parent budget alerted by a subcategory expense; two users are isolated; export returns budgets and alerts and nothing of other users; user deletion is idempotent and empties export; delete-by-category removes budgets and alerts for those categories only and needs at least one id; all four routes need the secret.

## Interface
- Routes above, exactly as in `budgets-service/CONTRACT.md`.
- No new commands. Same run/test/lint commands as ticket 01.

## Checks (run in order — cheapest first)
1. `uv run --directory budgets-service ruff check .`
2. `uv run --directory budgets-service pytest -q`
3. `(BUDGETS_DB_PATH=:memory: BUDGETS_SERVICE_SECRET=s uv run --project budgets-service uvicorn budgets_service.main:app --host 127.0.0.1 --port 8799 >/dev/null 2>&1 & pid=$!; for i in 1 2 3 4 5 6 7 8 9 10; do sleep 1; curl -sf -H 'X-Budgets-Secret: s' http://127.0.0.1:8799/v1/users/u1/export | grep -q '"budgets"' && ok=1 && break; done; kill $pid; [ "$ok" = 1 ])`

## Done when
- All checks exit 0.
- A second `evaluate` for the same month returns an empty `alerts` list.

## Not included
- Sending email (the Node app does that).
- Retry or outbox for failed sends; the contract is at-most-once.
- Any file outside `budgets-service/`.

## Handoff from 01
- Run: `uv run --project budgets-service uvicorn budgets_service.main:app --host 127.0.0.1 --port 8765`.
- `budgets_service.main:app` is built lazily from env on first access (module `__getattr__`), so importing the module creates no DB file. Env: `BUDGETS_SERVICE_SECRET`, `BUDGETS_DB_PATH`, `BUDGETS_FREE_MAX`.
- `db.connect(path)` returns `(conn, lock)`; `rules.spent_minor` and `rules.descendants` take plain dicts. In `create_app`, `conn` and `lock` are closure variables; helpers `prune`, `_budget`, `_now` are inner/private to `main.py`. Route handlers must hold `lock` and commit.
- Errors: raise `ApiError(status, code, message, **extra)`; validation → 422 `{"code":"validation_error","message","fields":[...]}`.
- Create checks in order: 404 `category_not_found`, 409 `budget_exists`, 403 `budget_limit_reached`. An empty `categories` list prunes every budget of that user — always send the full list.
