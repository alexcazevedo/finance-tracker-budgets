---
id: 08
status: done
model: haiku
depends_on: [07]
max_attempts: 3
files:
  - README.md
  - budgets-service/README.md
  - .env.example
  - .github/workflows/ci.yml
read:
  - PRODUCT.md
  - budgets-service/CONTRACT.md
  - package.json
  - playwright.config.ts
---
## Goal
Someone cloning the repository can run and test the feature, and understands why part of it is a Python service.

## Context
Facts to document (do not invent others):
- The budgets feature lives in `budgets-service/` (Python 3.13, FastAPI, SQLite, pytest, managed with `uv`). The Node app keeps UI, sign-in, its database and email, and calls the service over HTTP on `127.0.0.1:8765` with header `X-Budgets-Secret`. Contract: `budgets-service/CONTRACT.md`.
- Why: the assignment email asked for Python instead of Node.js while the repository is TypeScript; this is the smallest seam that honours both without rewriting or breaking the existing app.
- Run locally: terminal 1 `pnpm run budgets:dev`, terminal 2 `pnpm run dev`. Without the service only the Budgets page shows "temporarily unavailable".
- Tests: `pnpm run test:budgets` (pytest), `pnpm run check` (includes it; Playwright starts the Python service itself). Requires `uv` on PATH.
- Env: `BUDGETS_SERVICE_URL`, `BUDGETS_SERVICE_SECRET` (Node); `BUDGETS_SERVICE_SECRET`, `BUDGETS_DB_PATH`, `BUDGETS_FREE_MAX` (Python). Defaults work for local dev.
- Trade-offs and known gaps: two data stores, so no foreign keys (compensated by explicit delete calls and self-healing prune); alert delivery is at-most-once; "current month" uses the server's UTC date; the Dockerfile and deployment do not yet ship the Python service.

Edits:
- `README.md`: add a short "Budgets service (Python)" section after "Getting started" (prerequisite `uv`, the two run commands, link to `budgets-service/README.md`). Change nothing else.
- `budgets-service/README.md`: what it is, why, run, test, configuration table, design notes, trade-offs, known gaps. Under 120 lines.
- `.env.example`: a commented "Budgets service" block with the two Node variables.
- `.github/workflows/ci.yml`: in the `check` job add `- uses: astral-sh/setup-uv@v5` before `pnpm run check`. Change nothing else.

## Interface
none

## Checks (run in order — cheapest first)
1. `grep -q "budgets-service" README.md && grep -q "BUDGETS_SERVICE_URL" .env.example`
2. `grep -q "astral-sh/setup-uv" .github/workflows/ci.yml && uv run --with pyyaml python -c "import yaml; yaml.safe_load(open('.github/workflows/ci.yml'))"`
3. `test -f budgets-service/README.md && [ "$(wc -l < budgets-service/README.md)" -lt 120 ]`
4. `pnpm run test:budgets`

## Done when
- All checks exit 0.
- Both README files state the known gaps plainly.

## Not included
- Dockerfile or deployment changes.
- Any code change.
- Marketing language; claims not listed above.

## Handoff from 07
- Verified totals under `TZ=UTC`: 24 pytest, 216 unit tests (26 files), 168 E2E; `pnpm run check` exit 0.
- Additional true facts you may document: on a machine west of UTC one pre-existing E2E spec (`tests/e2e/transactions-list.spec.ts`) fails because the Transactions page formats dates in local time; running checks with `TZ=UTC` (as CI does) is the workaround, and the bug predates this feature. "Monthly reset" is proven by pytest with an explicit `month` input, not by an E2E test.
- With the budgets service down, the data export answers 503 rather than a partial archive; account deletion is retried by the hourly sweep.
