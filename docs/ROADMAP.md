# Roadmap

## Phase 1: the skill (prototype the loop)

_Skipped: the app MVP was built first (see `DECISIONS.md`, 2026-12-19). The skill is archived in `docs/archive/phase-1-skill/`._

Goal: the whole loop works inside a Claude session on real sources, so we learn what good output
looks like before building an app.

- [ ] Run the `learn-from-source` skill on 3 different source types (a video, an article, a docs page)
- [ ] Tune the concept map prompt until the maps feel right (not too broad, prerequisites correct)
- [ ] Tune quiz generation: recall-heavy, every item cited, distractors that are real misconceptions
- [ ] Try each practice mode at least once and note which ones are worth building first
- [ ] Settle the JSON schemas in `schemas/` based on what the skill actually produces
- [ ] Record the findings in `DECISIONS.md` (which modes, which prompts, what changed in the schemas)

Exit: you've learned something real with it, and the schemas are stable.

## Phase 2: the app

### Milestone 1: ingest and map

- [x] Confirm the stack and scaffold the app
- [x] Learning topics and sources: CRUD, depth setting
- [x] Ingestion for articles and YouTube (captions) → `source_chunks`
- [x] Concept map job → concepts, edges, misconceptions, with citations
- [x] Concept map view (list or graph) with citations you can click

### Milestone 2: path and quizzes

- [x] Learning path job → modules
- [x] Quiz generation + attempt flow + model grading with rubrics
- [x] `concept_mastery` updates on every attempt

### Milestone 2b: mastery gates

- [x] Strict module gates: locked, open, mastered (score, a written answer, answers on 2+ days)
- [x] Study guide per module (cited, generated lazily)
- [x] Module assessments: fresh questions, Pass or "Not Yet", no grades until submit
- [x] Not Yet: weak concepts, passages to re-read, prescription practice, 24 h retake cooldown
- [x] Targeted practice sets on request
- [x] Startup sweep for generation jobs orphaned by a worker restart
- [x] `pnpm smoke` covers the whole path with a simulated clock

### Milestone 2c: code challenges and highlighting

- [x] Syntax highlighting everywhere code appears (server-side Shiki tokens)
- [x] Topic code language: detected after ingest, editable in Edit topic
- [x] `code_challenge` quiz items: write or fix a function, visible examples, hidden tests as data
- [x] Sandboxed runner (`packages/runner`): QuickJS for JavaScript and TypeScript, Pyodide for Python, in a permission-restricted Node child with an empty environment
- [x] Generated reference solutions are verified in the sandbox before a quiz or assessment is stored
- [x] Run (examples), Check (hidden tests, practice only) and Submit (tests plus a graded explanation)
- [x] Sandbox security review and fixes
- [x] Challenge workspace UI
- [ ] Drills: a separate mode of many small code exercises (later)

### Milestone 3: more modes

- [ ] Projects in three sizes with checklists
- [ ] Teach-back (chat with a "confused student" persona, graded at the end)
- [ ] Find the bug, misconception hunt (predict-the-output shipped in Milestone 4)

### Milestone 4: retention

- [x] FSRS scheduling (`ts-fsrs`, pinned to FSRS-6): concepts enroll when their module is passed, due dates move only on review answers
- [x] Daily review queue and review sessions: saved questions are reused, so a session costs no generation call
- [x] Lapse rule: two consecutive review misses flag a concept "needs work"; an attempt at the mastery threshold clears it, and the module gate never moves
- [x] Module refresher and review question sets (one generation call each, only when asked)
- [x] Mastery heatmap across concepts (not started, learning, in review, needs work)
- [x] `predict_output` quiz kind for code topics: graded by rule, verified in the sandbox at generation time, not written evidence
- [x] CI: GitHub Actions runs typecheck, lint and all tests on Postgres 17 (the workflow is in the repo; the push needs the owner's go-ahead)
- [ ] Drill the weakest concepts across topics with new question modes (later)

### Milestone 4b: daily coach redesign

- [x] Today page: a plan of at most three steps (due review, one step forward, one refresher) with a minutes estimate
- [x] Topics and Progress pages; weekly study time estimated from answer timestamps against a goal
- [x] Focus mode for the quiz, practice, assessment and review runners (no header, Exit plus progress)
- [x] Coach tokens, Plus Jakarta Sans, a teal heatmap ramp and a matching dark palette
- [x] Dark mode: follows the OS appearance, with a Light / Dark / System switch in the top bar, no flash on load, and every page checked at 4.5:1 in both themes (2026-12-20)
- [x] Launch School style code blocks: always dark, header bar with a Copy button, line numbers, and the code editor on the same surface (2026-12-20)

### Milestone 4c: source library (learning programs, milestone 1 of 8)

- [x] Library of owner-approved sources by URL, tagged with subjects (1 to 8), with a Library page in the nav (now the Sources tab in Learn, 2026-12-21)
- [x] Review states: owner adds are approved at once; starter pack imports are proposed; rejected entries stay so they are not proposed again; archived entries are hidden
- [x] Starter pack for JavaScript (five suggested sources, imported as proposed for the owner to approve)
- [x] "Add from library" on a topic's Sources card, "Save to library" on web sources, and Start a topic from selected library sources
- [ ] Follow-up: the topic's Link and Paste source forms still lose what was typed when the server returns an error (see `lib/submit-keeping-values.ts`, which the library forms use)

### Milestone 4d: lessons and question types

- [x] Ordered Claude-written lessons per module, read in the app, with citations and "Beyond the source" labels
- [x] Strict reading gate on the quiz, practice and assessment (mastered modules and review exempt), and a `read` next step on Today
- [x] `multi_select` (select all that apply) graded by rule with partial credit, and prompts that make fact questions multiple choice
- [ ] Follow-up: deeper lessons. A real run gave sections of 285 to 826 characters against the 600 to 2500 the prompt asks for; change the lessons prompt depth guidance only with real runs to verify
- [x] Followed by the Learn hub (milestone 4e); auto-drafted programs now come after course companion mode

### Milestone 4e: Learn hub and agenda-only Today (2026-12-21)

- [x] Nav is Today, Learn, Progress; `/learn` replaces the Programs, Topics and Library list pages, which redirect there (307, filters kept)
- [x] Learn add box: paste a link, add a file, paste text or name a subject; one classifier previews only the shapes that fit, and one step starts a topic (or opens New program prefilled with the subject)
- [x] Learning tab (programs with their courses, standalone topics, next steps, mastered share, Being built, suggestions) and a Sources tab with everything the Library page did
- [x] A topic started from the add box takes the source's extracted title after ingestion, unless the owner renamed it or added a second source
- [x] Today is the agenda only: Next up, the Then queue, the week and In motion; with nothing set up it points to Learn
- [x] Followed by the course companion for master.dev outlines (milestone 4f)

### Milestone 4f: course companion, outline first (2026-12-21)

- [x] `packages/course-sites`: site adapter interface and a master.dev outline parser (DOM, JSON-LD and the course TOC), tested on a synthetic fixture
- [x] Paste a master.dev course URL in Learn: one program, one course per section, every lesson with its length, description and Watch link (one fetch of the public page, no Claude call; pasting again opens the same program)
- [x] Watched marks per lesson and per section, and a follow-along gate (all lessons watched, previous section started)
- [x] Starting a section makes a topic from its outline (one chunk per lesson) and an outline note in the generation user message
- [x] Today: "Watch next" for active companions, and ready sections as "Start Section n"; Learn: kind Companion with "N of M watched"
- [ ] Next: one-click transcript import. The extension opens each lesson in a background tab and reads it with the Readability reader it already has (no probe), filling the reserved transcript columns and enriching sections not yet started
- [ ] Then: other course sites, YouTube playlists and PDF chapters as companions
- [x] Then: auto-drafted programs (learning programs, milestone 3, milestone 4g)

### Milestone 4g: auto-drafted programs (2026-12-21)

- [x] New program is a wizard: subject and depth, a three-question intake (skippable), then Draft my program; Edit by hand keeps the old form. The Learn add box's Program shape opens the intake
- [x] Research call (the only CLI call with tools, `WebSearch` and `WebFetch`): curricula and references, plus sources proposed into the library (origin research), link-checked, never re-proposing rejected pages
- [x] Draft call: an outcome goal with done-when checks, the rationale, courses with objectives, hours, prerequisites and why-here, and a final capstone, checked against the depth's size rules
- [x] Draft review page: edit everything, reorder, add and remove courses, redraft one course, approve or reject proposed sources inline, warnings that never block, Create program
- [x] Drafted programs keep goal checks and per-course objectives, hours and planned sources; starting a course preselects its approved planned sources
- [x] Plan check after a completed course: at most 3 changes to unstarted courses with reasons naming weak concepts; Accept all through `updatePlannedCourses`, Dismiss, one per course
- [x] Today steps for a ready draft and a ready plan check; Learn's Being built lists drafts
- [ ] Next: one-click transcript import for companions (above)
- [ ] Then: the coverage check (learning programs, milestone 4), using the stored course objectives
- [x] Followed by project challenges (milestone 4h)

### Milestone 4h: project challenges, Frontend Mentor style (2026-12-21)

- [x] Capstone kind persisted at accept and backfilled for earlier drafted programs
- [x] Get the project brief (one call): pitch, difficulty, skills, hours, brief, required and Bonus stories, ideas to test yourself, and assets (spec and sample data, starter README, a safe SVG wireframe for UI projects, acceptance tests), with Copy and Download
- [x] Submit for review: a GitHub repo (private works through the owner's `gh` login), optional branch, live URL and note; the server copies, filters and redacts it and records what was sent
- [x] Review (one call, no tools): every story Met, Partly, Not yet or Cannot tell with evidence linked at the reviewed commit, strengths, improvements and next steps; the verdict is computed in code; improve and resubmit
- [x] Gate: every course of an ordinary program needs its project Met to complete; the next course stays locked until then
- [x] Program page project blocks (capstone highlighted), topic page Course project card, a Today `project` step, and Learn's Being built for briefs and reviews in flight
- [ ] Follow-ups: an owner override for `cannot_tell`; live-site checks; marking a course as capstone in hand-made programs; a project step in `pnpm smoke`; a 44 px target for the program card's "Open topic" link (concept mastery evidence and companion projects shipped in milestone 4i)

### Milestone 4i: test database, mastery evidence and companion final projects (2026-12-22)

- [x] Test database isolation: `apps/web` tests run only against `loopwise_test`, created and migrated by a vitest global setup; a guard refuses any non-`_test` database under Vitest; CI uses `loopwise_test`; the dev Postgres logs every write (`log_statement=mod`)
- [x] Mastery evidence from project reviews: briefs tag each story with the concepts it exercises (shown as "Exercises" chips); a ready review applies one averaged attempt per tagged concept through `applyAttemptToMastery`, once per submission and not again for a commit whose earlier review already updated mastery, without moving FSRS schedules or unlocking modules
- [x] Companion final projects: one capstone-style Final project after a companion's last section, available once that section starts, with the full brief, submit and review flow, shown on the program page, Today (never blocking) and Learn, and never gating anything
- [ ] Follow-up: prove the Met path with a topic whose concepts match a real repo (the quality-run review was Not Yet because the fixture topic's concepts did not match the repo)

### Learning programs (eight milestones, decided 2026-12-19)

1. [x] Source library
2. [x] Programs and courses: a program with a size (Overview, Working, Deep), ordered courses that are ordinary topics, and course gates that work like module gates (sticky). The Closures test topic was deleted
3. [x] Drafted outlines and the research agent (milestone 4g, as auto-drafted programs): Claude drafts a course outline marked beyond-source; for each course the library is checked first, then a research agent proposes new sources (origin research, status proposed) for owner approval
4. [ ] Coverage check: planned outline concepts compared with the concepts the map found, with gaps linking back to the research agent
5. [ ] Hours-based plan: total hours from the modules, weeks at the weekly goal, and Today picking steps from the current course
6. [ ] Shared concepts across courses: one concept and one mastery score across courses, prerequisites that span courses, no duplicate reviews
7. [ ] Placement check: skip a course's modules by passing their assessments up front
8. [x] Capstones (milestone 4h, as project challenges): a project per course and a capstone, reviewed story by story from the owner's GitHub repo rather than run in the code sandbox

### Milestone 5: more sources

- [ ] Docs-site crawler, PDF, repo, course upload
- [ ] Topics with several sources, plus synthesis questions

## Later ideas

- Browser extension: "learn this page"
- Export to Anki
