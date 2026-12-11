# Finance Tracker — take-home task

A personal finance tracker built with TanStack Start, Drizzle (Postgres via
embedded PGlite), TanStack Query, Tailwind/shadcn UI and Paraglide i18n.

**Your task is in [TASK.md](TASK.md).**

## Getting started

Requirements: Node.js 22+ and pnpm 10 (`corepack enable` will pick up the
pinned version). Use `pnpm`, not `npm`.

```bash
pnpm install
pnpm exec playwright install chromium   # for E2E tests
pnpm run dev                            # http://127.0.0.1:3000
```

No `.env` is needed for local development: the database is an embedded
PGlite instance under `./data/pg`. See `.env.example` for optional settings
(set `AI_FAKE=1` if you don't want to configure an AI provider).

`pnpm run check` runs typecheck, lint, unit tests and E2E tests together.
Project conventions are documented in [CLAUDE.md](CLAUDE.md) (identical to
[AGENTS.md](AGENTS.md)).

## Budgets service (Python)

The monthly category budgets feature lives in `budgets-service/`, a small
Python 3.13 FastAPI service with its own SQLite store. The Node app keeps the
UI, sign-in, its database and email, and calls the service over HTTP on
`127.0.0.1:8765`. Prerequisite: [`uv`](https://docs.astral.sh/uv/) on PATH.

```bash
pnpm run budgets:dev   # terminal 1: budgets service on 127.0.0.1:8765
pnpm run dev           # terminal 2: the app on http://127.0.0.1:3000
```

Without the service running, the Budgets page shows "temporarily
unavailable", the data export is refused (503) rather than sent without
budgets, and account deletion waits for the next hourly sweep. Everything
else, including recording transactions, keeps working.

See [budgets-service/README.md](budgets-service/README.md) for why it is
Python, how to test it, configuration, and known gaps.

## How we'd like you to work

You're welcome — encouraged — to use AI coding agents. Treat the task as
you would a real feature in an unfamiliar codebase.

In the interview we'll ask you to:

- walk us through your workflow and your conversations with the agent(s);
- explain the design of your solution and how it fits the existing code;
- demo the feature running locally.

Please keep your agent session history and any agent configuration you
used so you can show them. Note that `.gitignore` excludes `.claude/`,
`.agents/`, `.mcp.json` etc. — remove those entries if you'd like to commit
your setup.
