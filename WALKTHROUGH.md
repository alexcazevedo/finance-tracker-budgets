# Walkthrough — how the budgets feature was built

A plain-language tour of what was asked, what was decided, the steps taken, and what changed. For exact numbers and the full list of findings, see `REPORT.md`.

## 1. What was asked

`TASK.md` asks for **monthly category budgets** in the finance tracker:

- a Budgets page in the main menu;
- add a budget for a category, change its limit, remove it;
- show the limit, what was spent this month, what is left, and a clear "over budget" state;
- a budget on a parent category also counts its subcategories;
- only spending counts (income and refunds do not lower "spent");
- budgets start again every month;
- one email when a budget goes over, never more than one per budget per month;
- Free plan: up to 3 budgets. Pro plan: no limit;
- nothing that works today may break, and budgets are user data, so export and account deletion must cover them.

The invitation added one more rule: **use Python instead of Node.js**.

## 2. The main decision

The given repository is a TypeScript (Node) app. Rewriting it in Python was not realistic and was not the task. So the feature was split in two:

- **A small Python service** (`budgets-service/`) owns everything about budgets: storing them, the rules, the maths, and the "should we send an email?" decision.
- **The existing Node app** stays as it is and gets only thin wiring: the page, the menu entry, and calls to the Python service.

This reading of the Python rule is an assumption. It was not confirmed with the recruiter.

## 3. How it works

```
Browser ──> Node app (pages, sign-in, main database, email)
               │  HTTP on 127.0.0.1:8765, with a shared secret header
               ▼
         Python budgets service (FastAPI + its own SQLite file)
```

The two sides share no database. Each time Node needs something, it sends Python a small **snapshot**: the user's categories and this month's transactions (ids, amounts and dates only; no names or descriptions), plus the user's plan. Python answers with the result.

Example — the user adds an expense:

1. Node saves the transaction as it always did.
2. In the background, Node asks Python: "with this snapshot, did any budget just go over?"
3. Python works out spent per budget. For each budget that is over, it tries to record "alert sent for this budget, this month". Only the first attempt succeeds.
4. Python returns the budgets that were newly recorded. Node sends one email for each.

If the Python service is down, saving the transaction still works. Only the Budgets page shows an "unavailable" message.

## 4. The rules, in plain words

| rule | how it is done |
|---|---|
| Money | whole numbers of the smallest unit (cents). Expenses are negative numbers. |
| Spent | the sum of expenses in the category and its subcategories, this month. Income is ignored. |
| Over budget | spent is strictly more than the limit. Exactly at the limit is not over. |
| Month | calendar month in UTC. Nothing is reset by a job; "spent" is simply recalculated from this month's transactions. |
| One email | one record per user, category and month. The database refuses a second one. |
| Free plan | Python refuses a 4th budget and tells Node the limit, so the page can show an upgrade notice. |
| Deleted category | its budgets and alert history are removed. |

## 5. Steps taken, in order

1. **Read the task and the code.** Indexed the repository, read `TASK.md`, `CLAUDE.md` and the places where transactions are written.
2. **Agreed the shape.** Talked through options (rewrite, Python only, Python service next to Node) and chose the service next to Node.
3. **Wrote a short product brief** (`PRODUCT.md`) and a UI note (`DESIGN.md`: the Budgets page should look like the existing Categories page).
4. **Cut the work into 8 small tickets** (`tickets/`), each with its own checks that must pass:

   | # | ticket |
   |---|---|
   | 01 | Python: storage, rules, plan limit |
   | 02 | Python: alerts, export, deletion |
   | 03 | Budgets page: menu entry, list, add, over state |
   | 04 | Edit, remove, Free-plan notice, "service down" state |
   | 05 | Over-budget email after spending changes |
   | 06 | Compliance: export, account deletion, category deletion |
   | 07 | End-to-end demo test and full check |
   | 08 | Docs and CI |

5. **Built the tickets one at a time.** Each ticket went to a fresh agent that saw only that ticket, the brief and the files it named. A ticket was done only when its checks passed.
6. **Checked the given repository for malicious code.** Nothing found.
7. **Fixed open points** found along the way (see section 7).
8. **Asked for an independent code review** from a separate agent that was given the diff and no conclusions. It found 0 critical, 3 major and 11 minor issues. All major and 10 minor ones were fixed; the rest are listed in `REPORT.md` with the reason.
9. **Published a copy** (not a fork) to a private GitHub repository and made CI pass there. That took five runs; every failure was in tests that existed before, not in the budgets tests.

## 6. What changed

Compared with the given repository: about 70 files touched, about 5,300 lines added, 23 removed.

### New: the Python service — `budgets-service/`

| file | what it is |
|---|---|
| `src/budgets_service/main.py` | the web API: list with status, create, change limit, delete, evaluate alerts, release an alert, export, delete a user's data |
| `src/budgets_service/rules.py` | two small functions: "which categories are under this one" and "how much was spent" |
| `src/budgets_service/db.py` | opens the SQLite file and creates the two tables (budgets, alerts) |
| `tests/` | 31 tests |
| `CONTRACT.md` | the agreement between Node and Python: every route, input, output and error |
| `Dockerfile`, `README.md`, `pyproject.toml`, `uv.lock` | how to build, run and install it |

About 380 lines of Python code and 320 lines of Python tests.

### New in the Node app

| file | what it is |
|---|---|
| `src/routes/_authed/budgets.tsx` | the Budgets page |
| `src/server/budgets.functions.ts` | what the page calls on the server |
| `src/server/budgets.server.ts` | builds the snapshot, runs the background alert check, helpers for export and deletion |
| `src/server/budgets-client.server.ts` | the HTTP client that talks to Python |
| `tests/budgets-*.test.ts`, `tests/e2e/budgets*.spec.ts` | 3 unit test files and 4 browser test files |

### Small edits to existing files

- **Places that save spending** (manual transactions, imports, receipts, recategorization): one extra line each that starts the background alert check.
- **Categories**: deleting a category also removes its budgets.
- **Export and account deletion**: budgets are included in the export and removed with the account.
- **Menu and texts**: a Budgets entry in the sidebar; all new texts in `messages/en.json`.
- **Settings**: two new environment variables (service address and secret). In production both sides refuse to start without a real secret.
- **Tooling**: `pnpm run check` now also runs the Python tests; the browser tests start the Python service by themselves; CI installs `uv` and builds a second Docker image.

## 7. Bugs found in the given code and fixed

- **Dates shown one day early** for users west of UTC on the transactions page.
- **Receipt purchases were saved as income** (positive amount), so no budget would ever count them.
- **A user could delete another user's category data**, because one function did not check who owned the category.
- **Flaky browser tests** in four existing files. Only waits and selectors were changed; no check was removed.
- **CI could not start** on the newest GitHub runner image; it is pinned to the previous one.

## 8. What is not done

- If the app crashes between "record the alert" and "send the email", that email is lost for the month. Never sending two was chosen over never missing one.
- Months are in UTC. A user far from UTC can miss an alert for an expense recorded right at the turn of the month.
- No deployment is wired (the same is true for the given Node app).
- Known security warnings in the given dependencies were not upgraded.

## 9. How to run it

Needs Node, `pnpm` and `uv`.

```bash
pnpm install
pnpm run budgets:dev   # terminal 1: Python service
pnpm run dev           # terminal 2: the app, http://127.0.0.1:3000
pnpm run check         # all checks: types, lint, unit, Python, browser tests
```

Last full check: 225 unit tests, 31 Python tests and 169 browser tests passed, locally and on GitHub Actions.

## 10. Reviewing the Python part on its own

`main` holds the whole feature. To read only the Python service as one change, there is a pull request from branch `feature/budgets-python-service` into branch `review-base/without-budgets-service`. The base branch is `main` with the `budgets-service/` folder taken out, so the pull request shows exactly that folder being added. It exists for reading and is not meant to be merged into `main`.

## 11. Where to read more

| file | content |
|---|---|
| `REPORT.md` | results, every review finding, every known gap |
| `PRODUCT.md`, `DESIGN.md` | the brief and the UI note |
| `tickets/` | the 8 tickets with their checks |
| `budgets-service/CONTRACT.md` | the Node–Python agreement |
| `budgets-service/README.md` | running the service alone |
