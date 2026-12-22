# Repository Primer

## What This Repo Is

Loopwise: a local, single-user web app that turns a learning source (link, upload, paste, or Chrome extension capture) into a cited concept map, a learning path and graded quizzes, with per-concept mastery. Claude runs through the logged-in Claude Code CLI on the owner's subscription (no API key).

## Product / Feature Structure

Source -> `ingest-source` job (extract, chunk) -> Generate (concept map, then learning path) -> per-module study guide and quiz (lazy, only for unlocked modules; code topics also get verified code challenges) -> graded attempts -> `concept_mastery` -> module assessment (Pass, or Not Yet with prescription and a 24 h cooldown) -> next module unlocks. Planning docs in `docs/` (PRODUCT, ARCHITECTURE, ROADMAP, PROMPTS, DECISIONS).

## Tech Stack

- **Framework:** Next.js 16 (App Router, Turbopack), React 19, TypeScript 6, pnpm 11 workspace, Node 24
- **Project structure:** `apps/web` (UI, routes, services, worker), `apps/extension` (MV3), `packages/contracts` (Ajv, types, semantic checks), `packages/runner` (code sandbox), `schemas/`, `prompts/`
- **Database:** Postgres 17 in Docker on 127.0.0.1:5433, Drizzle ORM 0.45 (migrations in `apps/web/drizzle`), pg-boss 12 queue in the `pgboss` schema
- **Auth:** none (local only). Capture routes need `X-Loopwise-Token`; other mutating `/api/*` routes reject foreign Origins (`apps/web/src/proxy.ts`)
- **Payments / analytics:** none
- **Styling:** Tailwind 4, shadcn/ui (base-nova, `@base-ui/react`), "Daily coach" tokens in `app/globals.css` (teal `#0f766e` accent, Plus Jakarta Sans, IBM Plex Mono) with a `.dark` palette chosen by the theme switch (System by default); building blocks in `components/coach/`
- **LLM:** `ClaudeCliClient` (`claude -p --output-format json --json-schema`) behind the `LlmClient` interface; no Anthropic SDK
- **Validation:** Ajv 2020 against `schemas/` plus semantic validators; one retry on failure

## Important Paths

| Path                                       | Purpose                                                         |
| ------------------------------------------ | --------------------------------------------------------------- |
| `apps/web/src/server/services/`            | All business logic; actions, routes and worker are thin callers |
| `apps/web/src/server/db/schema.ts`         | Drizzle schema (source of truth for tables)                     |
| `apps/web/src/server/jobs/`                | Queue names, pg-boss setup, job handlers                        |
| `apps/web/worker/index.ts`                 | Worker process entry                                            |
| `apps/web/src/server/ingest/`, `chunking/` | Extractors, chunker, VTT parser                                 |
| `apps/web/src/server/llm/`                 | CLI client, generate/validate/retry loop, grading, prompts      |
| `apps/web/src/server/generation/`          | Stage context, persistence of maps, paths and quizzes           |
| `apps/web/src/server/mastery/compute.ts`   | `computeMastery`, written by the owner (do not rewrite)         |
| `apps/web/src/server/progress/`            | Pure gate rules (`rules.ts`) and concept evidence queries       |
| `apps/web/src/server/review/`              | Pure FSRS schedule (`schedule.ts`) and item selection (`select.ts`) |
| `apps/web/src/server/services/review*.ts` | Review queue, sessions, refresher and heatmap; enrollment at Pass |
| `apps/web/src/server/services/library.ts`  | Source library: entries, review, starter packs, add to topic    |
| `apps/web/src/server/services/programs.ts` | Programs and courses: gate, start, planned edits, completion    |
| `apps/web/src/server/services/lessons.ts`  | Lessons: ensure, get, mark read, retry, `requireLessonsRead`    |
| `apps/web/src/lib/reading-gate.ts`         | Pure `decideReadingGate`                                        |
| `apps/web/src/lib/lesson-minutes.ts`       | `lessonMinutes`: reading time from text, not the model's guess  |
| `apps/web/src/lib/lesson-markdown.ts`      | Server markdown renderer for lessons (no raw HTML)              |
| `apps/web/src/components/lesson/`          | Lesson body, Lessons section, mark-read button                  |
| `apps/web/src/app/topics/[id]/modules/[moduleId]/lessons/[position]/` | Lesson page (not a focus route)     |
| `apps/web/src/server/services/program-drafts.ts` | Drafts: create, run (research, link check, draft), edit, redraft, accept |
| `apps/web/src/server/services/program-replans.ts` | Plan checks: request, run (read-only mastery summary), accept, dismiss |
| `apps/web/src/server/drafting/`            | The four drafting calls (`calls.ts`, the only place that passes CLI tools) and prompt blocks |
| `packages/contracts/src/program-draft.ts`  | Draft, redraft and replan semantic checks; `analyzeProgramDraft` for owner edits |
| `apps/web/src/lib/program-draft.ts`, `lib/objective-verbs.ts` | Intake limits, draft statuses, `weeksEstimate`; the objective verb list |
| `apps/web/src/lib/plan-check.ts`           | Pure `decidePlanCheck`: what the program page's Plan check panel shows |
| `apps/web/src/components/programs/draft-*.tsx`, `draft-edit.ts`, `replan-card.tsx` | Wizard, draft review (pure prerequisite renumbering), plan check card |
| `apps/web/src/app/programs/drafts/[id]/`   | Draft progress and review page                                  |
| `apps/web/src/server/services/projects.ts` | Project challenges: brief, submit, review, retry, viewed, Today and Learn reads |
| `apps/web/src/server/services/project-gate.ts` | Project gate facts and card summaries for `programs.ts` (no cycle) |
| `apps/web/src/server/projects/`            | `repo.ts` (gh fetch, filter, redact, manifest), `calls.ts` (brief and review, no tools), prompt blocks |
| `packages/contracts/src/project.ts`        | `checkProjectBrief`, `checkProjectReview`, `isSafeWireframeSvg` (client-safe as `contracts/project`) |
| `apps/web/src/lib/project-verdict.ts`, `lib/project-view.ts` | Pure verdict, project state, GitHub URL parse and blob links; view types |
| `apps/web/src/app/programs/[id]/courses/[courseId]/project/` | Project page (not a focus route) |
| `apps/web/src/components/projects/`        | Brief, stories, asset tabs, wireframe, submit form, review, history, difficulty badge, topic card |
| `apps/web/src/components/programs/course-project.tsx` | Program page course card project block (`projectKindLabel`, `showKind`) |
| `apps/web/src/server/services/project-evidence.ts` | `applyReviewEvidence`: review to `concept_mastery`, once, in the review transaction |
| `apps/web/src/lib/project-evidence.ts`     | Pure `storyConceptScores` (Met 1, Partly 0.5, Not yet 0, averaged per concept) |
| `apps/web/src/server/db/guard.ts`          | `assertSafeTestDatabase`: refuses a non-`_test` database under Vitest |
| `apps/web/test/db-url.ts`, `test/global-setup.ts` | Test database URL; create and migrate `loopwise_test` before the suite |
| `apps/web/src/lib/course-state.ts`         | Pure course gate (`decideCourseState`), depths, `topicDepthFor` |
| `apps/web/data/starter-packs/`             | Starter pack JSON (suggested sources per subject)               |
| `.github/workflows/ci.yml`                 | CI: Postgres 17, migrate, typecheck, lint, test (no smoke)      |
| `apps/web/src/server/jobs/sweep.ts`        | Worker-startup sweep of orphaned generation jobs                |
| `apps/web/src/lib/today-plan.ts`          | Pure Today plan (`planToday`, `hasLearning`); data from `services/today.ts` |
| `apps/web/src/components/today/agenda.tsx` | Today agenda: Next up card, empty or caught-up panel, In motion |
| `apps/web/src/app/learn/`                  | Learn hub page (`tab`, `show`, Sources `subject`, `q`, `status`) |
| `apps/web/src/components/learn/`           | Add box and preview, tabs, Learning list, Sources tab, rejected list |
| `apps/web/src/lib/intake.ts`               | Pure `classifyIntake`, `shapesFor`, `provisionalTitle`: the one detector |
| `apps/web/src/server/services/intake.ts`   | Start a topic from a link, paste, upload or subject, with rollback |
| `apps/web/src/server/services/learn.ts`    | `getLearnHub`: Learn items, Being built, suggestions (reads only) |
| `apps/web/src/app/api/learn/upload/route.ts` | Multipart upload that starts a topic (`startTopicFromUpload`) |
| `packages/course-sites/`                   | Course site adapters (`adapterForUrl`, master.dev outline parser), pure |
| `apps/web/src/server/services/companion.ts` | Companion import (`startCompanionFromUrl`, `createCompanionProgram`), Watched marks |
| `apps/web/src/lib/companion.ts`            | Pure companion helpers: site labels, lesson minutes, `PlanCompanion`, `isOutlineSource` |
| `apps/web/src/server/chunking/outline.ts`  | Outline source to one chunk per lesson (heading anchors) |
| `apps/web/src/components/programs/companion-lessons.tsx` | Program page lessons: Watch links, Watched toggles, Mark section watched |
| `apps/web/src/components/today/watch-actions.tsx` | Today's Watch link plus Mark watched for a watch-lesson step |
| `prompts/companion/outline-note-v1.md`     | Outline note appended to the stage user message for outline topics |
| `apps/web/src/components/coach/`          | Coach building blocks (StepCard, Meter, StatusPill, FocusBar)   |
| `apps/web/src/lib/theme.ts`                | Theme preference, `resolveTheme`, `applyTheme`, `THEME_SCRIPT`  |
| `apps/web/src/components/theme-switch.tsx` | Light / Dark / System switch in the header                      |
| `apps/web/src/components/theme-word.tsx`   | `ThemeWord`: a colour word that differs by theme                |
| `apps/web/src/components/code/`            | `CodeBlock` and the Copy button: every code block in the app    |
| `apps/web/test/contrast.test.ts`, `code-surface-contrast.test.ts` | WCAG checks that read `globals.css` |
| `apps/web/src/proxy.ts`                    | Origin guard and capture token check                            |
| `packages/contracts/src/`                  | Validators, semantic checks, generated types                    |
| `packages/runner/`                         | Sandbox for learner code: `RunnerPool`, child, engines (README) |
| `apps/web/src/server/code/pool.ts`         | Web process's lazy `RunnerPool` singleton                       |
| `apps/web/src/server/services/code-*.ts`   | Code language, Run, Check, hidden-test runs                     |
| `scripts/`                                 | `setup.ts`, `doctor.ts`, `smoke.ts`                             |
| `.env` / `.env.example`                    | Config (read by `apps/web/src/config.ts`, zod-validated)        |

## Build Commands

```bash
pnpm install
pnpm setup                       # .env + capture token
docker compose up -d             # Postgres
pnpm db:migrate                  # apply migrations (db:generate after schema edits)
pnpm dev                         # web (127.0.0.1:3737) + worker
pnpm typecheck && pnpm lint && pnpm test
pnpm build                       # Next.js production build
pnpm run doctor [--probe]        # NOT `pnpm doctor` (pnpm built-in)
pnpm smoke [--keep]              # real end-to-end run, uses Claude CLI
pnpm --filter extension build    # apps/extension/dist
pnpm --filter contracts schemas:types      # regenerate src/types.ts from schemas/
pnpm --filter contracts schemas:capture    # regenerate precompiled capture validator
```

## Environment Variables

**Required for build:** none (defaults apply).

**Required for full functionality:** `DATABASE_URL`, `LOOPWISE_CAPTURE_TOKEN` (from `pnpm setup`), a logged-in `claude` CLI.

**Tests:** `TEST_DATABASE_URL` (optional; default is `DATABASE_URL` with the name turned into `<name>_test`, so `loopwise_test`; it must end in `_test`).

**Optional:** `REVIEW_SESSION_SIZE` (10), `REVIEW_DAILY_LIMIT` (30), `REVIEW_REUSE_MIN_DAYS` (3), `REVIEW_LAPSE_MISSES` (2), `FSRS_REQUEST_RETENTION` (0.9), `FSRS_MAXIMUM_INTERVAL_DAYS` (365), `CODE_EXPLANATION_MIN_WORDS` (15), `LOOPWISE_RUNNER_DIR` (override where `packages/runner` is), `MASTERY_SCORE_THRESHOLD` (0.8), `MASTERY_MIN_DAYS` (2), `MASTERY_REQUIRE_WRITTEN` (true), `ASSESSMENT_PASS_MEAN` (0.8), `ASSESSMENT_PASS_CONCEPT_FLOOR` (0.6), `ASSESSMENT_RETAKE_COOLDOWN_HOURS` (24), `LOOPWISE_TIMEZONE` (machine zone), `APP_NAME`, `CLAUDE_MODEL_GENERATION` (claude-opus-5-5), `CLAUDE_MODEL_GRADING` (claude-sonnet-5-5), `CLAUDE_CLI_PATH`, `CLAUDE_TIMEOUT_MS` (600000), `CLAUDE_RESEARCH_TIMEOUT_MS` (900000), `CLAUDE_MODEL_REVIEW` (claude-opus-5-5), `LOOPWISE_GH_PATH` (gh), `PROJECT_REPO_MAX_MB` (50), `PROJECT_REVIEW_MAX_FILES` (200), `PROJECT_REVIEW_MAX_BYTES` (400000), `GENERATION_CONCURRENCY` (1), `LOOPWISE_PORT` (3737), `LONG_SOURCE_TOKEN_THRESHOLD` (100000), `STUDY_WEEKLY_GOAL_HOURS` (3), `STUDY_GAP_MINUTES` (10), `STUDY_LEAD_IN_MINUTES` (2).

## Common Gotchas

- Focus mode is decided by `isFocusRoute` in `lib/focus-route.ts`; a new runner route must be added there or it keeps the header. Waiting and outcome screens pass no `segments` to `FocusBar`, which then shows Exit only. Study minutes are estimates from answer timestamps; label them so in any new chart.
- Next 16 renamed middleware to `proxy.ts` (Node runtime). It enforces a Host allow-list (`127.0.0.1:<port>`, `localhost:<port>`, else 421) on every request, plus Origin and capture-token checks; logic is in `server/request-guard.ts`. Reaching the app by any other hostname fails by design.
- pg-boss 10+ needs `boss.createQueue` before use; `getBoss()` does it for every queue.
- `pnpm doctor` is a pnpm built-in; use `pnpm run doctor`.
- Never run a repo-wide Prettier. `pnpm format` is scoped to code dirs; running it over `.claude/`, `docs/` or `schemas/` reformats files you do not own.
- Turbopack and `contracts`: workspace package is consumed as TypeScript source; keep `.js` extensions on Ajv deep imports (`ajv/dist/2020.js`).
- CLI prompt caching needs a byte-identical `--json-schema` and system prompt across stages, so all stages use one envelope schema (`concept_map` / `learning_path` / `quiz`, exactly one filled). Changing either per stage drops cache reads to 0.
- The Chrome MV3 CSP forbids `eval`, so Ajv cannot run in the extension. The extension imports `contracts/capture`, a precompiled validator; rerun `schemas:capture` after changing `capture.schema.json`.
- Child `claude` processes run in an empty temp cwd with `ANTHROPIC_API_KEY` removed so the subscription login is used. Do not pass `--bare`.
- `loading.tsx` on `topics/[id]` and `sources/[id]` streams the shell with status 200, so a missing id returns HTTP 200 with the not-found UI.
- Generation jobs retry only on transient CLI errors (usage limit, overload, timeout); validation failures fail at once.
- Regenerating a concept map is refused once any attempt exists.
- `activities.payload` holds answers and rubrics. Only `toLearnerView` may feed the UI before an attempt.
- Activities live in three containers sharing one table: the initial quiz (both ids null), a practice set (`practice_set_id`), an assessment (`assessment_id`, mode `assessment`). Always filter with the helpers in `db/scopes.ts`, or assessment questions leak into practice counts.
- Module state is computed (locked, open, mastered); only `path_modules.mastered_at` is stored and it is sticky. Services take an injectable `clock` for tests; the gate rules count local days in `LOOPWISE_TIMEZONE`.
- Run exactly one worker. Its startup sweep cancels every active generation job as orphaned.
- Assessments say "Not Yet", never "fail". Answering an assessment item returns no grade until submit.
- Code never runs in the Node server process. `packages/runner` runs it in QuickJS or Pyodide (WASM, from `node_modules`, works offline) inside a `node --permission` child with an empty env. Node 24 has no network permission flag, so isolation is the WASM layer plus neutered network builtins; do not weaken either. A Python child is replaced after every request.
- `runner` files import siblings with `.ts` extensions (Turbopack cannot map `.js` to `.ts`; the child runs under Node type stripping). The web app bundles it via `transpilePackages`, and `server/code/pool.ts` passes `packageDir` because a bundled file cannot find its own folder.
- Hidden test data (`code.tests`) and the reference solution live in `activities.payload`; only `toLearnerView` may feed the UI before an attempt. Hidden runs never return guest stdout or error text.
- Postgres cannot use a new enum value in the migration that adds it; compare `mode::text` in checks.
- Review: only `submitReviewAnswer` and enrollment move `due_at`, `stability`, `difficulty`, `reps` and `last_reviewed_at`. `applyAttemptToMastery` skips them for enrolled concepts (`enrolled_at` set), so practice never reschedules. `enrolled_at` is write-once.
- `ts-fsrs` 6 is async, defaults to FSRS-7 and needs `version: "FSRS-6"` pinned. Short-term steps and fuzz are off: intervals are whole days, and a miss shows as `lapses + 1` with a next-day due date.
- "Needs work" (`needs_work_since`) is two consecutive review scores below 0.7, cleared by any attempt at or above the mastery threshold. It never touches `mastered_at`.
- Review reuses saved practice questions only, never assessment items; an item answered in the last `REVIEW_REUSE_MIN_DAYS` local days is skipped. `predict_output` is graded by rule (no model call) and is not written evidence; its `expected_output` must never reach the UI (`toLearnerView` drops it).
- Float scores: compare with `atLeast` from `progress/rules.ts` (tolerance `SCORE_EPSILON`), never `>=`, near a threshold.
- CI sets `LOOPWISE_TIMEZONE=UTC`; tests that depend on local days must pin it (`vi.hoisted`).
- Library URLs are canonical (`canonicalLibraryUrl`) and unique across every status; compare and store only the canonical form. Only `approved` entries reach topics, pickers and Start a topic. `sources.library_source_id` is set null if a library row is deleted, and archiving keeps it.
- Library services never call a model or fetch pages. Adding to a topic always goes through `addUrlSource`.
- Programs: courses with a topic or a `completed_at` are a fixed prefix; `updatePlannedCourses` only touches the tail and renumbers in two steps (negative temporary positions) because (`program_id`, `position`) is unique. A topic is in at most one course; no adoption of existing topics.
- The course lock lives in `getPathModuleStates` (`courseLockReason` into `decideModuleState`); it queries `program_courses` directly so `module-progress.ts` never imports `programs.ts`. `syncCourseCompletion` runs inside the assessment Pass transaction, so the next course is ready in the same request; `getProgram` also heals a missing `completed_at`.
- Today reads programs once through `getProgramsForToday()` (startable courses and each course topic's program label); the `start-course` step comes after review, continue and refresher.
- Program actions take ids from hidden fields (`programId`, `courseId`) and course lists as parallel `courseId`, `courseTitle`, `courseGoal` fields; field-level errors come from `ProgramFieldError`.
- A drizzle select inside a single-table query renders columns unqualified: a raw `sql` subquery that refers to an outer column must write it qualified (`"library_sources"."id"`), or it silently matches the inner table's column.
- React 19 resets uncontrolled form fields after every form action, including a failed one, so `<form action>` wipes what the learner typed on a server error. Use `submitKeepingValues` (`lib/submit-keeping-values.ts`) on forms that can fail. The topic Link and Paste source forms do not yet (follow-up in ROADMAP).
- `getTodayPlanInput` skips a topic whose reads throw (it may have been deleted mid-call) instead of failing Today; test files share one test database in parallel, so tests must scope assertions and cleanup to their own fixture ids.
- Lessons: one lazy stage per module (`generate-lessons`), carried in the shared envelope as the `lessons` member (exactly one member filled). `requireLessonsRead` is called by quiz view and submit, practice set request and answer, `runExamples`, `checkHidden`, and `startAssessment`/`requestPracticeSet`; never by review or the study guide. A module with `mastered_at` set is exempt, so the gate only affects open modules. Answering and submitting an assessment already in progress is deliberately not gated (only `startAssessment` is). Lessons persist only while `module_lessons` is `generating`, so read marks survive a duplicate job.
- `multi_select` is graded by rule (response `{ optionIndexes }`, no model call) and is not written evidence, like `multiple_choice`. It counts toward the assessment recall share, not written.
- Viewing a module page auto-queues a study guide AND lessons (a real Claude call each). Test fixtures must pre-insert ready or failed rows. `seedTopicWithQuiz` gives every module one read lesson by default; pass `{ lessons: false }` to test the gate. It deletes its half-built topic if a stage throws.
- Theme: the `THEME_SCRIPT` inline `<script>` must stay a plain inline script in `<head>` in `app/layout.tsx` (React hoists the stylesheet link above it, which is fine: it still runs before first paint) (it sets the `dark` class and `data-theme-pref` before first paint; `<html>` has `suppressHydrationWarning` for them). Do not move it to `next/script` `beforeInteractive`, which can paint the light theme first. The app has no CSP; adding one needs this script's hash.
- Every code block goes through `CodeBlock` (`components/code/code-block.tsx`), which sits on the always-dark `.code-surface` scope; use `plainCodeLines` for unhighlighted text. `test/code-block.test.ts` fails on a raw `<pre>` in `components/` outside `CodeBlock` and the challenge console. Inline code in prose stays theme-aware on `bg-muted`. To change code colours, edit the `.code-surface` block, not `:root` or `.dark`; the `--shiki-*` entries left there only colour the "Calls" text in `challenge/examples.tsx`.
- Copy that names a colour ("the dark tick", "Darker tiles") must go through `ThemeWord`, because the colour flips in dark mode (the dark heatmap ramp runs dim to bright). The ink panel is dark in both themes: use the `ink-panel-*` tokens on it, never `teal-mid` or a hex literal. Dialog backdrops use `bg-scrim`, not `bg-foreground/NN`.
- `test/contrast.test.ts` (page tokens, both themes) and `test/code-surface-contrast.test.ts` (the `.code-surface` block) parse `globals.css` directly. Keep token values as 6-digit hex or `var(--x)` and add any new text and background pair to the test's list. The study-surfaces block is delimited by `/* ── Code surface (owned by study surfaces) ── */`.
- There are no list pages under `/topics`, `/programs` or `/library`: `next.config.ts` redirects those exact paths to `/learn` (307, query kept). Link to `/learn` with params (`?show=programs`, `?show=topics`, `?tab=sources&subject=...`; build Sources URLs with `libraryHref` from `components/library/subject-filter.tsx`), never to the old paths, and revalidate `/learn` after content changes. The nav marks Learn active on every topic, source and program page.
- `classifyIntake` (`lib/intake.ts`) is the single detector for what was pasted; the add box, the intake services and the provisional-title rename all use it. Add a new kind there and in `shapesFor`, not in a component. The add box is a textarea (pasted text can have newlines), focused by the `N` hotkey.
- The provisional-title rename runs in the ingest pipeline, which lives in the worker: after changing `server/ingest/pipeline.ts` (or anything it imports), restart the worker or it keeps the old code. Never start a second worker.
- Today renders the planner's `add-topic` step as the empty or caught-up panel, never as a numbered step. "In motion" reuses `getLearnHub({ clock, plan })` with the plan input Today already read.
- Companion programs (`programs.companion_url` set): the gate keeps the started prefix, so a section needs the previous section started (topic or `completed_at`), not completed, plus every lesson watched. Ordinary programs still need the previous course completed; `decideCourseState` takes `companion: null` for them. `updatePlannedCourses` refuses companions, and the program page hides the planned-course editor.
- The outline note goes in the stage USER message only (`ctx.outlineNote`, from any ready source with `meta.companion.kind = "outline"`). Never put it in the system prompt or vary `--json-schema`, or prompt caching drops to 0.
- `course-sites` adapters parse a DOM `ParentNode`, not a string: the server builds it with jsdom (as `server/ingest/html.ts` does), the extension will use `DOMParser`. Keep the package free of dependencies and server imports, because `lib/intake.ts` uses it client side.
- `apps/web/test/fixtures/private/` is gitignored (the real master.dev page). Never commit it, and never copy its titles or descriptions into tracked files, tests or messages; assert counts and structure only. No test or check may request master.dev.
- Companion fixtures: parsing and import tests need adapter-matched URLs (`createCompanionProgram` refuses lesson links off the course's origin and path). Seeded DB fixtures for UI checks should avoid real hosts where possible: after creating one through the service, point its `program_lessons.url` at a reserved host such as `https://lessons.invalid/...`, because a Watch link on Today and the program page opens the stored URL as it is (a seeded master.dev link 404s for the owner).
- Today's `watch-lesson` steps come after the other steps and outside their three-step cap (at most 2, one per active companion program); count "at most 3" without them in tests.

- Drafted programs: the research call is the only CLI call with tools (`--tools WebSearch,WebFetch --allowedTools WebSearch,WebFetch`); everything else sends `--tools ""`. Only `server/drafting/calls.ts` may pass `tools`, and `test/cli-tools.test.ts` enforces it. Draft, research, redraft and replan schemas are separate from the topic envelope; do not merge them into it.
- Every draft, redraft and plan-check call is owner-pressed (Draft my program, Try again, Redraft this course, Check the plan). Never add an automatic trigger, and never press them in a browser check: seed `program_drafts` and `program_replans` rows directly with status `ready` and hand-written JSON.
- Research sources are only ever inserted as `proposed` with origin `research`, after canonicalizing, skipping rejected or archived urls, and a guarded link check. Never auto-approve them; only approved sources reach a topic.
- `updatePlannedCourses` keeps `objectives`, `hours`, `why_here` and `planned_source_ids` on kept course ids when those fields are not passed; Edit courses relies on that. Replans apply only through it, and `acceptReplan` refuses when a named course has started or gone since the check.
- The worker's startup sweep fails draft rows left `researching` or `drafting` and replan rows left `running` ("Interrupted; try again"), never re-queueing them. A seeded in-flight fixture turns `failed` after every worker restart; re-seed it if you need that state.
- `BuildingItem` drafts carry `kind: "draft"`, `draftId` and an href to `/programs/drafts/<id>`, and no `topicId`. Build links and React keys from `href`, never `topicId`.
- `program_replans` has one non-failed check per completed course (unique index); a failed one can be requested again. `listReadyReplans` (Today) skips checks with no changes; the program page's `listReplans` returns them.
- Projects: the server fetches submitted repos with the owner's `gh` login (`server/projects/repo.ts`: `execFile`, no shell, temp dir removed in `finally`, symlinks skipped, nothing executed). Claude never gets GitHub or any tools for briefs or reviews; `cli-tools.test.ts` still allows tools only in `server/drafting/calls.ts`.
- Secrets files are dropped by name and secret-looking values become `[redacted]` before a bundle is stored or sent. The manifest holds paths, sizes and counts, never a value, and project views never carry file contents.
- The project verdict is computed in code (`decideVerdict`: Met iff every required story is `met`), never taken from the model. Bonus stories never count; `cannot_tell` is not met.
- Every course of an ordinary program needs its project Met to complete (`decideCourseState` with `project`; `syncCourseCompletion`, `healCompletion` and `syncCourseCompletionForCourse` apply it). Companions are excluded (their one Final project never gates), a topicless course completes on a Met review alone, and `completed_at` stays sticky. Tests that complete a course by mastery need `seedMetProject` from `test/helpers/projects.ts`.
- Wireframes render only as an `<img>` data URI (`wireframeDataUri`), after `isSafeWireframeSvg`; never inline SVG or `dangerouslySetInnerHTML`. Evidence links come only from `githubBlobUrl`.
- Every brief and review is owner-pressed (Get the project brief, Try again, Regenerate brief while nothing is submitted, Submit for review). Never enqueue one from a page view, a course start or a Pass, and never press them in a browser check: seed `PJ-` rows (helpers in `test/helpers/projects.ts` for tests; id-scoped SQL for the dev database, see the test database gotcha).
- The startup sweep fails project rows left `generating`, `queued`, `fetching` or `reviewing` ("Interrupted; try again") and never re-queues them; one submission per project can be in flight (partial unique index).
- Today's `project` step: at most one (`pickProject`). A blocking project (every module mastered, not Met, and not a topicless course with no brief) ranks right after review; otherwise an unopened review or a workable project comes after the plan check, inside the cap. Today's start-course step and `listStartableCourses` skip a ready course once its project row exists; the program page still offers Start. Learn `project` items carry only `href`.
- Tests run only against `loopwise_test` (vitest `globalSetup` creates and migrates it; `test.env.DATABASE_URL` points every worker at it). `server/db/client.ts` throws under `VITEST` for any database whose name does not end in `_test`, so no vitest file or scratch config can reach the dev database. To seed fixtures for a browser check in the dev database, write id-scoped SQL (fixed prefixed ids such as `baa00000-...`, prefixed titles) and run it with `docker compose exec -T postgres psql -U loopwise -d loopwise < seed.sql`; delete by those ids and verify with a SELECT. Never weaken the guard to seed. `pnpm dev`, the worker and `pnpm smoke` stay on the dev database, which logs every write (`log_statement=mod`, `docker compose logs postgres`).
- Mastery evidence: briefs (prompt v2) tag stories with offered keys `c1`..`c40`; `course_projects.concept_keys` maps them to concept ids; views carry concept names only (`StoryView.concepts` has no `key`), so keys never reach the client. A ready review calls `applyReviewEvidence` in its transaction: required tagged stories only, averaged per concept, through `applyAttemptToMastery` (never `compute.ts` edits, no `attempts` rows, no FSRS moves, no module unlock). It is idempotent (`evidence_applied_at`, `FOR UPDATE`) and a resubmission records `evidence_skipped = 'same_commit'` only when an earlier submission of the same project and commit already updated at least one concept (`evidence_concepts > 0`, `evidence_skipped` null); an earlier review that scored nothing (all `cannot_tell`, or untagged) does not block it. Briefs from milestone D have no tags and apply no evidence until regenerated. Offered keys steer the brief strongly, so test the Met path only with a topic whose concepts match the repo.
- Companion final project: exactly one `course_projects` row (`kind = 'capstone'`) on the LAST section's course row; every other section is refused ("Companion programs have one final project, after the last section."). `companionFinalProjectState` locks it until the last section has a topic or `completed_at`. It never gates: companions stay out of the course-state project input and `course-state.ts` is unchanged. On Today it is never blocking (`isBlocking` checks `companionFinal`), is offered even with no brief, inside the cap, labelled "Final project" (`TodayStep.kindLabel`, rendered by `stepKindLabel`); watch-lesson steps stay after the cap. The program page renders it as its own row after the last section, not inside `CompanionSection`. The brief's `companion_note` is in the user message only.

## Workflows

- Add a table or column: edit `db/schema.ts`, `pnpm db:generate`, `pnpm db:migrate`.
- Change a generated shape: edit `schemas/*.json`, `pnpm --filter contracts schemas:types`, update `prompts/` and `docs/PROMPTS.md`.
- Verify end to end after pipeline, gate or review changes: `pnpm smoke` (about 30 CLI calls, 5-6 min, simulated clock, includes the code challenge path).
- Change runner behaviour: edit `packages/runner`, run `pnpm --filter runner test` (real children, about 1.5 min); the README there holds the threat model and limits.

- Review flow: Pass -> `enrollPassedModule` -> concepts due on their FSRS date -> `startReviewSession` (reuses saved questions) -> `submitReviewAnswer` (attempt, mastery, schedule and lapse rule in one transaction) -> `completeReviewSession`. Needs work -> `requestRefresherSet`. Starved concepts -> `requestReviewSet`. Tests: `review-service.test.ts`, `heatmap.test.ts`, `review-schedule.test.ts`, `review-select.test.ts`.
- Source library: edit `data/starter-packs/<subject>.json` (schema in `lib/starter-pack.ts`) and register the file in `services/library.ts`; imports land as proposed. Pure helpers in `lib/library-url.ts` and `lib/subjects.ts`.
- Review tables: `review_sessions`, `review_items` (per question, `attempt_id` set when answered); `concept_mastery` holds the FSRS state.

## Notes

Decisions are logged in `docs/DECISIONS.md`. The Phase 1 skill was skipped and is archived in `docs/archive/phase-1-skill/`.
