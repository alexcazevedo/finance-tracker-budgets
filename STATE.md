# STATE — rewrite after every ticket completes; never append. ≤30 lines total.

## Now
Run finished. All 8 tickets done; follow-up fixes and one independent review applied. See REPORT.md.

## Next
Nothing queued.

## Done
- 01 Python budgets core · 02 Python alerts, export, deletion · 03 Budgets page · 04 edit, remove, cap notice, outage state
- 05 over-budget email · 06 compliance export/delete · 07 success demo spec · 08 docs + CI
- Follow-up: timezone bug, racy rule-deletion test, alert retry on refused email, month-boundary E2E, Docker image for the Python service
- Independent review (0 critical, 3 major, 11 minor): fixed or recorded in REPORT.md
- Final `pnpm run check`: exit 0 — 225 unit, 31 pytest, 169 E2E
- GitHub Actions green on `780b995` after pinning the runner and removing races from existing specs

## Decisions
- execution: sequential, in place
- Python↔Node contract in `budgets-service/CONTRACT.md`
- "never more than one email" wins over "never miss one": claims are released only when the provider refuses a message
- production refuses to boot without budgets settings; readiness probe deliberately not tied to the budgets service
- background evaluate never prunes; status and create do
- `sweepExpiredDeletions` isolates each user's failure (change to pre-existing code)

## Blockers
- none
