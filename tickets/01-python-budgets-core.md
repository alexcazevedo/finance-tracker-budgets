---
id: 01
status: done
model: sonnet
depends_on: []
max_attempts: 3
files:
  - budgets-service/pyproject.toml
  - budgets-service/.python-version
  - budgets-service/uv.lock
  - budgets-service/src/budgets_service/**
  - budgets-service/tests/**
  - .gitignore
read:
  - budgets-service/CONTRACT.md
---
## Goal
A runnable Python budgets service that stores budgets and answers "limit, spent, left, over" for a month, with the free-plan cap.

## Context
`budgets-service/CONTRACT.md` is binding: implement it exactly for these routes only — `GET /health`, `POST …/budgets/status`, `POST …/budgets`, `PATCH …/budgets/{id}`, `DELETE …/budgets/{id}` — plus auth, configuration, storage schema (create both tables now) and every item under "Rules the service owns" except alerts.

Stack: Python 3.13 (`.python-version`), `uv` project with `src/` layout and a build backend so the package is importable; FastAPI + uvicorn + pydantic; SQLite through the stdlib `sqlite3` only (no ORM). Dev deps: pytest, httpx, ruff.

Keep rules pure and separate from HTTP: descendants lookup and spent calculation live in `rules.py` and take plain data, so they are tested without a server. The app is built by a factory so tests inject `:memory:` and a secret.

Tests (pytest, core logic): parent includes descendants at depth ≥2; cycle in categories does not hang; income/refunds ignored; other months ignored; `over` is strict; uncategorized or unknown categories count nowhere; one budget per category (409); free cap at 3 and Pro unlimited; cap does not block edit/remove; self-healing prune; 401 without secret; 422 on bad limit and bad month.

Add `data/budgets.db*` to `.gitignore`.

## Interface
- Package `budgets_service`; `budgets_service.main:app` (ASGI app from env); `budgets_service.main.create_app(db_path: str, secret: str, free_max: int = 3) -> FastAPI`
- `budgets_service/rules.py`: `descendants(category_id, categories) -> set[str]`, `spent_minor(category_id, categories, transactions, month) -> int`
- `budgets_service/db.py`: connection + schema bootstrap
- Run: `uv run --project budgets-service uvicorn budgets_service.main:app --host 127.0.0.1 --port 8765`
- Test: `uv run --directory budgets-service pytest -q`; lint: `uv run --directory budgets-service ruff check .`

## Checks (run in order — cheapest first)
1. `uv run --directory budgets-service ruff check .`
2. `uv run --directory budgets-service pytest -q`
3. `(BUDGETS_DB_PATH=:memory: uv run --project budgets-service uvicorn budgets_service.main:app --host 127.0.0.1 --port 8799 >/dev/null 2>&1 & pid=$!; for i in 1 2 3 4 5 6 7 8 9 10; do sleep 1; curl -sf http://127.0.0.1:8799/health | grep -q ok && ok=1 && break; done; kill $pid; [ "$ok" = 1 ])`

## Done when
- All three checks exit 0.
- Status for a parent budget counts a grandchild expense and ignores a refund.

## Not included
- `evaluate`, `export`, user deletion, delete-by-category routes (ticket 02).
- Docker, deployment, migrations tooling, async DB drivers, an ORM.
- Any change outside `budgets-service/` except the one `.gitignore` line.
