# Contributing to Loopwise

Loopwise is a personal project built for one learner on one machine, but issues and pull requests are welcome. For anything bigger than a small fix, open an issue first so we can agree on the approach.

## Development setup

You need Node 24, pnpm 11, Docker and a logged-in Claude Code CLI (see the [README](README.md#requirements)).

```bash
pnpm install
pnpm setup              # .env and the capture token
docker compose up -d    # Postgres on 127.0.0.1:5433
pnpm db:migrate
pnpm dev                # web + worker at http://127.0.0.1:3737
```

Run exactly one worker. Its startup sweep treats every in-flight job as orphaned.

## Before you open a pull request

```bash
pnpm typecheck && pnpm lint && pnpm test
```

CI runs the same three steps against Postgres 17 (`.github/workflows/ci.yml`). `pnpm smoke` is a real end-to-end run that spends about 30 Claude CLI calls; run it after pipeline, gate or review changes, but it is not part of CI.

## Ground rules

- **Tests use their own database.** `apps/web` tests run only against `loopwise_test`, which the Vitest global setup creates and migrates. A guard refuses any database whose name does not end in `_test`; never weaken it. Test files share that database in parallel, so scope assertions and cleanup to your own fixture ids.
- **Claude calls are owner-pressed.** Drafting a program, checking a plan, writing a project brief and reviewing a project only run when the owner presses a button. Never add an automatic trigger. Tests and browser checks seed the rows they need (helpers in `apps/web/test/helpers/`) instead of calling Claude.
- **Business logic lives in services** (`apps/web/src/server/services/`); actions, routes and the worker stay thin.
- **Schema changes:** edit `apps/web/src/server/db/schema.ts`, then `pnpm db:generate` and `pnpm db:migrate`. For a generated JSON shape, edit `schemas/`, run `pnpm --filter contracts schemas:types`, and update `prompts/` and `docs/PROMPTS.md`.
- **Never run a repo-wide Prettier.** `pnpm format` is scoped to code directories; do not run Prettier over `docs/`, `schemas/` or `.claude/`.
- **Record decisions** in `docs/DECISIONS.md` (date, decision, why) and keep the README and docs in step with the code.

## Style

- House style for all prose (docs, UI copy, commit messages): no em dashes or en dashes. Use commas, colons, parentheses or "to".
- Assessments say "Not Yet", never "fail".
- Commit messages use conventional prefixes with a scope where it helps: `feat(web): ...`, `fix(runner): ...`, `docs: ...`, `chore: ...`.

## Code of conduct

By taking part you agree to the [code of conduct](CODE_OF_CONDUCT.md).
