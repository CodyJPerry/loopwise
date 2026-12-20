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
- [x] Coach tokens, Plus Jakarta Sans, a teal heatmap ramp and a matching dark palette (no toggle yet)
- [ ] A dark mode toggle (later)

### Milestone 5: more sources

- [ ] Docs-site crawler, PDF, repo, course upload
- [ ] Topics with several sources, plus synthesis questions

## Later ideas

- Browser extension: "learn this page"
- Export to Anki
