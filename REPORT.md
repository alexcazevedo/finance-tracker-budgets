# REPORT — Monthly category budgets

- **Vision:** monthly category budgets for the finance tracker (TASK.md), owned by a small Python service next to the existing Node app.
- **Mode:** mvp · **owner:** agent proxy · **ui:** crafted · execution: sequential, in place
- **Outcome:** done. All 8 tickets done, none blocked; then one round of fixes and one independent code review, whose findings were fixed or are listed below.
- **Assumption:** "use Python instead of Node.js" was read as: the new feature is written in Python; the given TypeScript app stays and gets only thin plumbing.

## Owner decisions

AGREE 4, DIVERGE 0, ESCALATE 0 (from `PRODUCT.md` → Grill log). No DIVERGE or ESCALATE rows.
Owner's plan verdict: APPROVE.

## Ticket board

| # | ticket | model | attempts | status |
|---|---|---|---|---|
| 01 | Python budgets core (storage, rules, plan limit) | sonnet | 1 of 3 | done |
| 02 | Python alerts, export, deletion | sonnet | 2 of 3 | done |
| 03 | Budgets page: nav, list, add, over state | sonnet | 1 of 3 | done |
| 04 | Edit, remove, Free-cap notice, outage state | sonnet | 1 of 3 | done |
| 05 | Over-budget email after spending changes | sonnet | 1 of 3 | done |
| 06 | Compliance: export, hard delete, category delete | opus | 1 of 3 | done |
| 07 | Success demo spec + full check | sonnet | 1 of 3 | done |
| 08 | Docs + CI | haiku | 1 of 3 | done |

Blocked tickets: none.

## How to run

Prerequisites: Node, `pnpm`, and `uv` on PATH.

```bash
pnpm install
pnpm run budgets:dev   # terminal 1: Python service on 127.0.0.1:8765
pnpm run dev           # terminal 2: app on http://127.0.0.1:3000
```

Probe: `curl -s http://127.0.0.1:8765/health` → `{"status":"ok"}`.

Checks: `pnpm run check` (typecheck, lint, unit, pytest, E2E; Playwright starts both servers itself).

## Verification

Final full check after the last change, in the machine's own timezone (UTC-3): **exit 0**.

| check | result |
|---|---|
| typecheck | pass |
| lint | 0 warnings, 0 errors |
| unit (vitest) | 225 passed, 26 files |
| Python (pytest) | 31 passed |
| E2E (Playwright) | 169 passed |

Docker image of the Python service: built and run. `/health` answers; a wrong secret gets 401; the container refuses to start when the secret is unset or is the development default.

GitHub Actions on commit `780b995`: both jobs green. `check` — 225 unit, 31 pytest, 169 E2E passed; `docker` — both images built and published.

Getting there took five runs, and none of the failures was in the budgets tests:

| run | E2E | failure | fix |
|---|---|---|---|
| 1 | not reached | `ubuntu-latest` is now 26.04; the pinned Playwright cannot install Chromium there | check job pinned to `ubuntu-24.04` |
| 2 | 168 passed, 1 failed | import spec clicked Dashboard then Import without waiting; the second click cancelled the first navigation | wait for the dashboard URL |
| 2, re-run | 166 passed, 3 failed | the above, a categories spec matching a name in both the list and the still-open dialog, and a connection reset | scoped the assertions to the main region |
| 3 | 168 passed, 1 failed | same categories race on an assertion the previous fix missed | scoped as well |
| 4 | 168 passed, 1 failed | connection reset on the request that creates the test user | fixture retries once on a thrown transport error |
| 5 | 169 passed | — | — |

For comparison, the untouched upstream code was run once on the same runner (temporary branch, since deleted): 148 passed, 2 failed, in two of the same specs. The suite was already flaky there. One green run does not prove it is now stable.

### Acceptance criteria → proof

| TASK.md criterion | proof |
|---|---|
| Budgets page in main nav | `tests/e2e/budgets.spec.ts`, `budgets-demo.spec.ts` |
| Add / change limit / remove | `tests/e2e/budgets.spec.ts` |
| Limit, spent, left, clear over state | `budgets.spec.ts`, `budgets-demo.spec.ts` |
| Parent budget includes subcategories | same two specs; `budgets-service/tests/test_budgets.py` |
| Only spending counts | demo spec, `budgets-alerts.spec.ts` (income sends no email), pytest |
| Resets every month | `budgets.spec.ts` (an expense dated last month does not count), pytest with explicit `month` |
| Email when over, at most one per budget per month | `budgets-alerts.spec.ts`, demo spec, `test_alerts_compliance.py`, `tests/budgets-alerts.test.ts` |
| Free 3 budgets, Pro unlimited | `budgets.spec.ts` (cap notice, then Pro adds a 4th), pytest |
| Existing features keep working | whole suite; "outage does not block saving" in `budgets-alerts.spec.ts` |
| Same compliance as other user data | `budgets-compliance.spec.ts`, `tests/budgets-compliance.test.ts`, `tests/compliance.test.ts` |

## Final review

### Shape

```
Browser ── Node app (UI, sign-in, Postgres, email)
              │  HTTP, 127.0.0.1:8765, header X-Budgets-Secret
              ▼
        budgets-service (Python 3.13, FastAPI, SQLite)
```

Node sends a snapshot (the user's categories and this month's categorized transactions) plus the plan. Python owns storage, the plan limit, spent/left/over, and the "one alert per budget per month" decision. Python never reads Node's database and stores ids and numbers only. The contract is `budgets-service/CONTRACT.md`.

### New

| path | what |
|---|---|
| `budgets-service/` | service, contract, README, Dockerfile, 31 tests |
| `src/routes/_authed/budgets.tsx` | Budgets page |
| `src/server/budgets-client.server.ts` | HTTP client, typed errors |
| `src/server/budgets.server.ts` | snapshot, overview, alert check, compliance helpers |
| `src/server/budgets.functions.ts` | server functions |
| `src/routes/test-budgets-outage.ts` | TEST_MODE-only outage switch for E2E |
| `tests/budgets-*.test.ts` (3 files) | unit tests |
| `tests/e2e/budgets*.spec.ts` (4 files) | E2E tests |

### Changed in the existing app

| path | change |
|---|---|
| `transactions.functions.ts`, `imports.functions.ts`, `receipts.functions.ts`, `categorization.functions.ts` | one fire-and-forget `queueBudgetAlertCheck(userId)` after each spending write (once per bulk action) |
| `src/server/compliance.server.ts` | budgets in export (JSON + 2 CSVs); budgets deleted before and after the account's rows; sweep isolates each user |
| `src/server/categories.functions.ts` | deleting a category removes its budgets; alert check after reassign and re-parent; ownership check (see below) |
| `src/routes/api.export-data.ts` | 503 with a message when budgets are unreachable |
| `src/server/env.ts` | budgets settings; required in production |
| `src/server/email.ts` | typed error when the provider refuses a message |
| `src/components/sidebar.tsx`, `src/components/ui/action-buttons.tsx`, `messages/en.json` | nav entry, optional `aria-label`, strings |
| `playwright.config.ts`, `package.json` | Python service started for E2E; `budgets:dev`, `test:budgets`; `check` runs pytest |
| `README.md`, `.env.example`, `.github/workflows/ci.yml`, `.gitignore`, `.dockerignore` | docs, env sample, `setup-uv` and Python image in CI, ignores |
| `src/routeTree.gen.ts` | regenerated by the build |

### Changes to behaviour that existed before

1. `sweepExpiredDeletions` used to stop the whole pass when one user's deletion threw. It now catches per user, logs, and returns the number actually deleted.
2. Data export fails (503) while the budgets service is down, instead of always succeeding.
3. Account hard delete waits for budgets to be deleted first; the hourly sweep retries.
4. In production the app refuses to boot without `BUDGETS_SERVICE_URL` and a non-default `BUDGETS_SERVICE_SECRET`, because export and account deletion cannot complete without the service.
5. The account-deleted email and the export description mention budgets.

### Bugs found in the given repository and fixed

- **Dates one day early west of UTC.** `src/routes/_authed/transactions.tsx` parsed stored dates as UTC and formatted them in local time. Now formatted in UTC. `tests/e2e/transactions-list.spec.ts` failed on the untouched repo on this machine and passes now.
- **Receipt purchases stored as income.** A transaction created from a scanned receipt was saved with a positive amount, while expenses are negative everywhere else (the receipt-matching code already assumes that). Budgets would never have counted them. Now stored negative. Existing rows are not migrated.
- **Deleting another user's category data.** `deleteCategory` never checked that the category belonged to the caller, and two of its cleanup statements filter by category id only. It now returns "Category not found" first.
- **Racy tests.** `tests/e2e/import-rules.spec.ts` read a row count and then clicked a row the list refresh could remove; it now waits for the row to leave the list. `import-dedup`, `import-summary` and `categories` specs had the races listed under Verification. Only waits and locator scopes changed; no assertion was removed or weakened.
- **CI could not start.** The workflow's `ubuntu-latest` no longer works with the pinned Playwright; the check job is pinned to `ubuntu-24.04`.

### Independent code review

One review pass by a separate agent on the strongest model, given the diff and no conclusions: 0 critical, 3 major, 11 minor.

Fixed:

| finding | fix |
|---|---|
| Bulk recategorization started one background check per row (major) | one check per bulk action, and checks are coalesced per user: one in flight, one follow-up |
| A check that timed out on the Node side could still record a claim nobody sends (major) | background evaluate waits 15 s instead of 3 s; with coalescing the queue no longer builds. The remaining window is documented |
| Missing budgets settings silently disabled export and deletion in production (major) | both sides refuse to start; the development secret is rejected in production |
| Background evaluate could delete a budget newer than its snapshot | evaluate no longer prunes; it skips unknown categories |
| Alert history of a deleted category could survive a failed cleanup call | prune removes alert history too |
| Budget created while an account is being erased could outlive it | second budgets delete after the Postgres deletes |
| Alert emails with amounts went to unverified addresses | sent only to a verified address; nothing is claimed until then |
| Reassign-on-delete and re-parenting changed spending without a check | both trigger a check |
| Claim released on any send error, so a second email was possible | released only when the provider refuses the message (4xx) |
| Receipt transactions never counted | sign fixed (above) |
| Edit/Delete buttons had no row context; errors not linked to inputs | `aria-label` per row, `aria-describedby` on inputs |
| Mutations returned `{ ok, code }` instead of the repo's `{ success }` / `{ error }` | changed |
| Tests: no cross-user test; loose text assertions | pytest for another user's PATCH/DELETE; exact text on the spent cell |

Not fixed, by decision:

- **UTC month vs. local dates.** A user far from UTC who records, right after the server's month has turned, an expense dated in the month that just ended gets no alert for that month. Fixing it needs a per-user timezone, which the app does not have.
- **Readiness probe.** The reviewer suggested adding the budgets service to `/health/ready`. Not done: it would take the whole app out of rotation when only budgets are down.
- **Test gaps.** The alert hook is tested end to end only on the manual "add transaction" path; import, receipt and recategorization hooks have no dedicated test. The "no extra email" checks wait a fixed 1.5 s.

## Findings left as they are

- `pnpm audit` lists 144 known vulnerabilities in the given dependencies (8 critical). Not upgraded.
- `/mcp` is unauthenticated and test routes are gated only by `TEST_MODE=1`. Both predate this work.
- No trojan, backdoor or other malicious code was found in the given repository (pattern scan of tracked files, hooks, install scripts and lockfile sources; transitive dependencies were not read).

## Known gaps

- No deployment is wired, as for the Node app. The Python service keeps one SQLite file on one volume, so it runs as a single instance.
- An alert is lost for the month if the Node process dies or times out between claiming and sending, if delivery is uncertain (provider 5xx, network error), or if the release call fails. "Never more than one email" was chosen over "never miss one".
- Two data stores, no foreign keys; kept consistent by explicit delete calls and by the service pruning budgets of unknown categories.
- A Pro user who downgrades keeps existing budgets above 3; only adding is blocked.
- Creating a budget or lowering a limit below current spending does not send an email; the next spending change does.
