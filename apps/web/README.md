# web: the Loopwise app and worker

The Next.js 16 app (App Router, React 19) that serves the UI on http://127.0.0.1:3737, plus the pg-boss worker that ingests sources and runs every Claude call. Setup and scripts are in the [root README](../../README.md); settings are in [docs/CONFIGURATION.md](../../docs/CONFIGURATION.md).

## Why one app and one worker

Loopwise is local and single-user, so the app and its worker share one Postgres database and one codebase. Requests stay fast because anything slow (fetching a page, extracting a PDF, a Claude call that can take minutes) is a queued job the worker picks up. Run exactly one worker: on startup it treats every in-flight job as orphaned and re-queues or fails it.

## How it works

- **Thin callers, fat services.** Pages, server actions (`src/server/actions/`), route handlers (`src/app/api/`) and job handlers (`src/server/jobs/handlers/`) are thin. All business logic is in `src/server/services/`.
- **Pure rules.** Gate and planner logic with no I/O lives in `src/lib/` and `src/server/progress/`, `review/` and `mastery/`, so it is unit-tested directly.
- **Database.** Drizzle ORM over Postgres 17. `src/server/db/schema.ts` is the source of truth; migrations are in `drizzle/`. Queue tables live in the `pgboss` schema.
- **Claude.** `src/server/llm/` holds `ClaudeCliClient` (the logged-in `claude` CLI, no API key), the generate, validate and retry loop, and grading. Prompts are versioned files in the repo's `prompts/`. Only `src/server/drafting/calls.ts` may give the CLI tools (web research); a test enforces it.
- **Pipelines.** `src/server/ingest/` and `chunking/` turn sources into cited chunks; `src/server/generation/` persists maps, paths, lessons and quizzes; `src/server/projects/` fetches submitted repos with `gh` and redacts secrets.
- **Code.** Learner code never runs in this process. `src/server/code/pool.ts` hands it to [packages/runner](../../packages/runner/README.md).
- **Request guard.** `src/proxy.ts` allows only `127.0.0.1:<port>` and `localhost:<port>` as the host, rejects foreign Origins on mutating `/api/*` routes, and checks `X-Loopwise-Token` on capture routes.
- **UI.** Tailwind 4 and shadcn/ui, with the "Daily coach" tokens and light and dark palettes in `src/app/globals.css` and building blocks in `src/components/coach/`.

## Use

```bash
pnpm dev                       # from the repo root: web and worker together
pnpm --filter web test         # Vitest against the loopwise_test database
pnpm --filter web typecheck
pnpm db:generate               # after editing src/server/db/schema.ts
pnpm db:migrate
```

Tests run only against a database whose name ends in `_test` (`loopwise_test` by default). `test/global-setup.ts` creates and migrates it, and `src/server/db/guard.ts` refuses anything else. Fixtures that would need a Claude call are seeded directly (helpers in `test/helpers/`).

Deeper design notes: [docs/ARCHITECTURE.md](../../docs/ARCHITECTURE.md).
