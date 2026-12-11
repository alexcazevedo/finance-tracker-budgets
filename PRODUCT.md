---
mode: mvp
routing_profile: cloud
parallel_default: sequential
owner: agent
ui: crafted
---

# Monthly category budgets

## What / why
Users of the finance tracker can see what they spent but cannot plan against
it. This adds monthly spending limits per category, with an over-budget email,
and a Free-plan cap that nudges upgrades to Pro (TASK.md).

The take-home instruction asks for Python instead of Node.js, while the
repository is a TypeScript app. Decision by the human owner: the whole budgets
feature lives in a separate small Python service (FastAPI, its own SQLite
store, pytest). The existing Node app stays as it is and gains only thin
plumbing: the Budgets page, a nav entry, server functions that identify the
user and forward to Python, sending alert emails through the existing email
helper, and compliance calls. Python never touches the Node database; Node
calls Python over HTTP on localhost with a shared secret.

UI reference: the existing Categories page. Budgets should look and behave
like a sibling of it.

## Primary user story
As a signed-in user, I set a monthly limit on a category and see limit, spent
this month, what is left, and a clear over-budget state, so that I control my
spending instead of just tracking it.

## Rules
- One budget per category. A parent and its subcategory may both have one;
  each is computed on its own, so a subcategory expense counts toward both.
- A budget on a parent category includes spending in all its descendants.
- Spent is the sum of expenses (negative amounts) dated in the current
  calendar month. Income and refunds never reduce it. Uncategorized spending
  counts toward no budget.
- "Current month" is decided by the server's UTC date. On the 1st, spent
  starts from zero, the limit carries over, and the email allowance renews.
- "Over" means spent is strictly greater than the limit.
- The over-budget check runs only after spending changes: a transaction is
  added, edited, imported, scanned from a receipt, or recategorized. It does
  not run when a budget is created or its limit is edited.
- At most one email per budget per calendar month, even if the limit is raised
  and crossed again. Emails go only to users with an email on file.
- Free plan: up to 3 budgets; a 4th is blocked with a message naming the limit
  and a link to Billing. Pro: unlimited. Budgets above the cap after a
  downgrade are kept; only creation is blocked.
- Amounts are integer minor units end to end, shown with the app-wide currency
  label.

## Availability and compliance
- If the budgets service is down, only the Budgets page degrades: it shows a
  "temporarily unavailable" state with a retry. Saving, importing and
  recategorizing transactions never fail or block because of budgets; a missed
  alert check is picked up at the next spending change.
- Budgets are user data. The data export includes them and fails rather than
  silently omitting them. Account deletion does not complete until the user's
  budgets are deleted (the existing hourly sweep retries). Deleting a category
  removes its budget.
- Logs carry ids and counts only, never amounts or category names.

## Out of scope
- Past-month history, rollover of unused budget, custom periods
- Per-account or per-currency budgets, an overall (non-category) budget
- Warnings before the limit (for example at 80%), alerts other than email
- Special handling on Pro to Free downgrade beyond blocking creation
- Production packaging of the Python service (Dockerfile, second container,
  deployment) — accepted gap, stated in the hand-in notes
- Rewriting or moving any existing Node feature

## Success demo
Done when I can sign in, add a budget on a parent category, record an expense
in one of its subcategories that pushes it over, see the budget marked over on
the Budgets page, and find exactly one over-budget email — with the Python
tests and `pnpm run check` both green.

## Grill log
| # | question | recommendation | answer | tag |
|---|----------|----------------|--------|-----|
| 1 | What counts as "going over" and which events trigger the email? | Over = spent strictly greater than limit. Check runs only after spending changes (add, edit, import, receipt scan, recategorize), not on budget create or limit edit. First over-budget check in a month sends one email; none after, even if the limit is raised and crossed again. | Same as recommended. Smallest set of triggers; someone editing a limit is already on the page. | AGREE |
| 2 | Can parent and subcategory both hold a budget, and how many budgets per category? | One budget per category. Parent and subcategory budgets coexist, each computed independently; each counts toward the Free limit; uncategorized spending counts toward none. | Same as recommended. Needs no extra blocking rule and fits "parent includes subcategories". | AGREE |
| 3 | What does the user experience when the budgets service is unavailable? | Only the Budgets page degrades (unavailable state with retry). Transaction saves, imports and recategorization never fail. Compliance is strict: deletion waits until budgets are deleted; export fails rather than omitting budgets. | Same as recommended. | AGREE |
| 4 | What does "this month / resets every month" mean, and what is out of scope? | Current calendar month by transaction date, server UTC date decides the month. Reset: spent from zero, limit carries over, email allowance renews. Page shows current month only. Free user at 3 is blocked with a message and a link to Billing. Out: history, rollover, custom periods, per-account or per-currency budgets, pre-limit warnings, non-email alerts, overall budget. | Same as recommended; also put special downgrade handling out of scope. | AGREE |
