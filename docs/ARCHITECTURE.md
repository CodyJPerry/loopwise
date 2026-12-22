# Architecture

Phase 1 runs entirely inside a Claude session through the skill in
`.claude/skills/learn-from-source/`. This document describes the **Phase 2 app**. The pipeline
stages are the same in both, which is why Phase 1 is a good prototype.

## Pipeline

```
┌──────────┐   ┌───────────────┐   ┌─────────────┐   ┌──────────────┐   ┌───────────────┐   ┌──────────────┐
│ Sources  │──▶│ Ingest +      │──▶│ Concept map │──▶│ Learning     │──▶│ Practice loop │──▶│ Mastery +    │
│          │   │ normalize     │   │ generation  │   │ path         │   │ (activities)  │   │ spaced review│
└──────────┘   └───────────────┘   └─────────────┘   └──────────────┘   └───────────────┘   └──────┬───────┘
                                                            ▲                                       │
                                                            └────────── weak concepts ──────────────┘
```

Every stage after ingestion is a **queued job** that calls the Claude API, validates the JSON
against `schemas/`, and stores the result. Stages can be re-run on their own (for example,
regenerating quizzes without re-ingesting).

## Ingestion by source type

| Type      | How                                                                                                                  | Citation anchor                    |
| --------- | -------------------------------------------------------------------------------------------------------------------- | ---------------------------------- |
| YouTube   | Captions via `yt-dlp --write-auto-subs --skip-download` (or a transcript library); fall back to Whisper on the audio | `t=MM:SS`                          |
| Article   | Fetch, then Readability-style main-content extraction                                                                | Heading anchor or paragraph number |
| Docs site | Crawl from a start URL using the sitemap or same-prefix links; cap pages and depth                                   | URL + `#section`                   |
| PDF       | `pdftotext -layout` or a PDF parser; OCR only if no text layer                                                       | Page number                        |
| Repo      | Shallow clone; README, `docs/`, then the main source files by size and importance                                    | `path:line`                        |
| Course    | Public outline of a supported site (companion); logged-in lesson pages through the Chrome extension; paste or upload | Lesson heading                     |

**Chunking.** Split on natural boundaries (headings, transcript pauses, lessons) into chunks of
about 500 to 1,500 tokens, each with an `anchor`, `position` and `source_id`.

**Long sources.** Generate the concept map in two passes: summarize each section into candidate
concepts, then merge and dedupe across sections. Use prompt caching for the chunk text when
several stages read the same source.

## Draft data model (Postgres)

```
learning_topics   id, title, depth (skim|learn|master), created_at
sources           id, topic_id, type, url, title, status, meta (json), ingested_at
source_chunks     id, source_id, position, anchor, text, token_count
concepts          id, topic_id, slug, name, summary, difficulty (1-5)
concept_sources   concept_id, chunk_id                       -- where each concept is grounded
concept_edges     from_concept_id, to_concept_id, kind (prerequisite|related|contrasts)
misconceptions    id, concept_id, statement, correction, chunk_id
learning_paths    id, topic_id, version
path_modules      id, path_id, position, title, goal
module_concepts   module_id, concept_id
activities        id, module_id, mode (quiz|project|teach_back|predict|find_bug|misconception|synthesis),
                  payload (json, validated against a schema), difficulty
activity_concepts activity_id, concept_id
attempts          id, activity_id, response (json), score (0-1), feedback (json), created_at
concept_mastery   concept_id, score (0-1), stability, difficulty, due_at, last_reviewed_at, reps
```

## Grading

- Multiple choice: deterministic.
- Select all that apply (`multi_select`): deterministic, no model call. The response is
  `{ optionIndexes }` (non-empty, unique, in range). Score is `max(0, (right picks - wrong picks) /
  right options)` to 2 decimals, so picking everything scores low. Feedback marks every option and
  gives the misconception text for wrong picks. Like `multiple_choice` it is not written evidence
  for mastery, and a concept counts as shown only on a perfect answer. Options carry `correct` and
  `misconception`, which `toLearnerView` drops before an attempt.
- Short answer, explain-why, teach-back: the model grades against a rubric made at generation time
  and returns a score, feedback, and which concept ids the answer showed or missed.
- Projects: a self-check against a requirements checklist, with optional model review of pasted
  code or a write-up.

## Mastery and spaced review

Mastery and review are separate on purpose. Mastery (`concept_mastery.score`) answers "does the
learner know this now", and gates modules. Review answers "when should this come back".

- Each graded attempt updates `concept_mastery.score` for every concept the activity covers.
- **Enrollment.** A concept joins the schedule when its module is passed: `enrollPassedModule` runs
  inside the assessment hand-in transaction, seeded by the concept's mean in that assessment.
  `enrollMasteredModules` backfills modules mastered before review existed (worker startup sweep).
  Both are idempotent (`enrolled_at` is write-once).
- **Scheduler.** FSRS through `ts-fsrs` 6.x, pinned to FSRS-6 (`review/schedule.ts`). Target recall
  `FSRS_REQUEST_RETENTION` (0.9), longest interval `FSRS_MAXIMUM_INTERVAL_DAYS` (365). Short-term
  steps and fuzz are off, so intervals are whole days. A score maps to a rating: below 0.5 Again,
  0.5 to below 0.7 Hard, 0.7 to below 0.9 Good, 0.9 and above Easy. (The lapse rule below counts
  its own misses, below 0.7.)
- **Only reviews move the schedule.** `due_at`, `stability`, `difficulty`, `reps` and
  `last_reviewed_at` change on enrollment and on review-session answers. Practice and refresher
  answers update the score (and so the gate) but never the schedule of an enrolled concept.
- **Queue.** "Due today" means `due_at` before the start of the next local day in
  `LOOPWISE_TIMEZONE`. Needs-work concepts come first, then the most overdue. A session takes up to
  `REVIEW_SESSION_SIZE` (10) and at most `REVIEW_DAILY_LIMIT` (30) concepts are reviewed per day;
  the rest show as debt (overdue, needs work) instead of piling into one session.
- **Reuse, no generation.** `review/select.ts` picks one saved question per due concept from the
  practice and initial-quiz containers, never an assessment item (they stay unseen for the next
  assessment). Preference: predict_output, then written kinds, then multiple choice, then code
  challenges; never-answered first, then least recently answered; nothing answered in the last
  `REVIEW_REUSE_MIN_DAYS` (3) local days. Concepts with no usable question are "starved", and the
  learner can queue one review question set (one Opus call per module, only on request).
- **Answering.** `submitReviewAnswer` goes through `gradeAndStoreAttempt` with the `afterInsert`
  hook, so the attempt, the mastery update, the schedule update, the lapse rule and
  `review_items.attempt_id` commit in one transaction.
- **Lapse rule.** A review score below 0.7 is a miss. `REVIEW_LAPSE_MISSES` (2) consecutive misses
  set `needs_work_since`; any attempt scoring at least the mastery threshold clears it. It never
  touches `mastered_at`: a mastered module stays mastered and the next one stays open. The learner
  gets a module refresher (re-read passages, plus an optional refresher practice set).
- **Heatmap.** `getTopicHeatmap` gives every concept one state: not started, learning, in review,
  needs work, in two statements per topic.
- **Data.** `concept_mastery` gains `fsrs_state`, `lapses`, `enrolled_at`, `review_misses`,
  `needs_work_since`; `review_sessions` and `review_items` record each session; `practice_sets.reason`
  gains `refresher` and `review`. Service entry points: `services/review.ts`,
  `services/review-enroll.ts`; the pure rules are in `review/`.

## UI (Daily coach)

- **Direction.** One question per page: "what do I do now?". Off-white page, near-black ink, one
  teal accent (`#0f766e`) for every action; light teal marks the current place; dashed outlines
  mark what is locked or later. Plus Jakarta Sans for everything (headings get weight, not a new
  face), IBM Plex Mono for code. Tokens sit on the shadcn variable names in
  `apps/web/src/app/globals.css`, so `components/ui/*` follows; a matching `.dark` palette is
  switched by the theme (see Theme and code surfaces below).
- **Navigation.** `components/app-header.tsx` has three places: Today (`/`, also `/review`),
  Learn (`/learn`, plus every `/topics/...`, `/sources/...` and `/programs/...` page) and
  Progress (`/progress`), then the theme switch at the right. Below 640 px the nav takes its own
  row and the switch sits beside the wordmark. Breadcrumbs under Learn start from
  `LEARN_CRUMB` ("Learn / topic", or "Learn / program / Course n" for a course topic).
- **Today.** `services/today.ts` gathers the review queue, each topic's next step and the
  needs-work concepts; `lib/today-plan.ts` (`planToday`, pure) turns them into at most three
  ordered steps with a minutes estimate: due review first, then one step forward in the most
  recently active topic, then one refresher, then a startable course. Today is the agenda only;
  adding content happens in Learn. `app/page.tsx` renders the first step with a button as a
  large "Next up" card (`components/today/agenda.tsx`; a due review starts in one press), the rest
  as a compact "Then" queue of `StepCard`s (a step with nothing to press yet is a dashed "later"
  card), and an aside with the week chart and "In motion" (the first three `getLearnHub()` items
  with a mastered meter). The planner's `add-topic` step is never a numbered step: with nothing set
  up (`hasLearning` false) the page shows only a "Nothing on the agenda yet" panel linking to
  `/learn`; when everything is done it shows the caught-up message with a quiet link to Learn.
  After those steps come up to two `watch-lesson` steps, outside the three-step cap: the next
  unwatched lesson of each active companion program (touched in the last 14 days, or the only
  one), most recently touched first, with an external Watch link and Mark watched
  (`components/today/watch-actions.tsx`). A ready companion section is the start-course step,
  named "Start Section n".
- **Study time.** There is no timer. `lib/study-time.ts` estimates minutes from answer timestamps:
  answers closer than `STUDY_GAP_MINUTES` (10) are one sitting and the gaps count in full, each
  sitting adds `STUDY_LEAD_IN_MINUTES` (2), and a longer gap counts for nothing.
  `services/study.ts` (`getWeeklyStudy`) groups them by local day, Monday first, against
  `STUDY_WEEKLY_GOAL_HOURS` (3). Every chart says "estimated from your answers".
- **Focus mode.** `lib/focus-route.ts` (`isFocusRoute`) is true on the quiz, practice set and
  assessment pages and on `/review?session=`. There the header is hidden and the runner shows a
  `FocusBar` (Exit plus segmented progress; Exit alone on waiting and outcome screens).
- **Building blocks.** `components/coach/` holds `StepCard`, `Meter` (value with a threshold
  tick), `StatusPill` (always a word and an icon, never colour alone; Not Yet is amber),
  `LockedCard` (dashed, with the reason), `FocusBar`, `ModuleBar` and `WeekChart`.
  `components/page-section.tsx` has the titled card `Section`, `Placeholder` and `SectionError`;
  each page wraps every read in `settled()` (`lib/settled.ts`) so one failed read shows its own
  error instead of breaking the page.
- **Heatmap.** `components/mastery/heatmap.tsx` shades each concept with a five-step teal ramp
  (validated as an ordinal ramp, labels at least 4.5:1; in dark mode the ramp runs the other way,
  dim to bright, so a stronger score always stands further from the page); never-answered cells are hatched, due
  cells ringed and needs-work cells get an amber corner. It appears on the topic page and, per
  topic, on Progress.

## Theme and code surfaces

- **Resolution.** `lib/theme.ts` is the one source of the rules: a preference (`light`, `dark` or
  `system`, stored in `localStorage` under `loopwise-theme`; anything else means `system`),
  `resolveTheme(preference, systemDark)` and `applyTheme`, which sets the `dark` class and a
  `data-theme-pref` attribute on `<html>`. Tailwind's `dark:` variant and the `.dark` token block
  key off that class; `color-scheme` is set in the `:root` and `.dark` blocks so native controls
  and scrollbars follow.
- **No flash.** `app/layout.tsx` renders `THEME_SCRIPT` (a constant string built only from the
  constants in `lib/theme.ts`) as a plain inline `<script>` in `<head>` (React hoists the stylesheet link above it; the script still runs before first paint), with
  `suppressHydrationWarning` on `<html>` for the class and attribute it adds. A plain inline script
  is parser-blocking, so the theme is set before first paint. `next/script` with
  `beforeInteractive` is not used: its execution is queued by the Next runtime and does not block
  hydration, so the light theme could paint first (Next 16 guide "preventing flash before
  hydration"). The app has no CSP; adding one requires this script's hash.
- **Switch.** `components/theme-switch.tsx` sits at the right of the header: a radio group
  labelled Theme (Light, Dark, System; one tab stop, arrow keys move and choose). Choosing writes
  storage (System clears it) and applies the theme at once with transitions paused for the swap.
  On System it follows `prefers-color-scheme` live; other tabs follow through the `storage` event.
  The chosen option is styled from the `<html>` attribute, not React state, so it is right on
  first paint. Focus routes hide the header and so the switch, but they still follow the theme.
- **Dark pass.** Every page uses tokens; no light surface is hard-coded. The ink panel (This week,
  "Be sure you're clear on", the last Not Yet) is dark in both themes, so its accents are
  `--ink-panel-accent`, `-accent-foreground`, `-accent-hover`, `-link` and `-track`, one value
  each with no `.dark` override. Dialog backdrops use `--scrim` (it would light the page if it
  used `--foreground`). The heatmap names a label colour per step (`--heat-N-ink`). Copy that
  names a colour ("the dark tick", "Darker tiles") goes through `components/theme-word.tsx`
  (`ThemeWord`), which displays only the current theme's word; the other is `display: none`, so
  screen readers skip it too. `app/not-found.tsx` replaces Next's built-in 404, whose inline
  styles painted white in dark mode.
- **Contrast.** `test/contrast.test.ts` reads `globals.css` and checks every text and background
  pair in use, in both themes (including the 10% status washes and `teal-ink/85`), at 4.5:1; it
  also checks that the ink panel tokens are identical in both themes and that each heatmap step
  stands further from the card than the last.
- **Code blocks.** Every code block goes through `components/code/code-block.tsx` (`CodeBlock`,
  server-renderable, props `lines`, `lang`, `title?`, `showLineNumbers?`, `copy?`; it also exports
  `codeText`, `plainCodeLines`, `showsLineNumbers` and `languageName`): a header bar with the
  language (or the title) and a Copy button, a line-number gutter (on for two or more lines, off
  for one) and horizontal scroll for long lines. The Copy button (`code/copy-button.tsx`, a small
  client island) copies the rendered `pre code` text and says Copied for 2 s; the gutter is an
  `aria-hidden`, unselectable sibling outside `<code>`, so neither copying nor selecting picks
  the numbers up. Program output uses `plainCodeLines` with `lang="text"` and a title (for
  example "Your output").
  `components/rich-text.tsx`, the lesson body, predict-output, assessment and attempt results use
  it; `test/code-block.test.ts` fails on any raw `<pre>` in `components/` outside `CodeBlock`
  and the challenge console.
- **Always-dark code.** The `.code-surface` scope (in `@layer components`, so a consumer's utility
  class still wins) gives the `--shiki-*` token variables and its own `--code-*` surface values
  (panel `#3a3f42`, bar `#2b2e30`, rule, gutter, label, active line, selection, cursor, focus)
  regardless of `.dark`. Highlighting (`server/highlight`) is unchanged; it already emits
  `var(--shiki-token-*)`. The Launch School style palette was lightened until every token reaches
  4.5:1 on the panel (constants `#c3a6ff`, comments `#a7b1b5`, grey italic).
  `test/code-surface-contrast.test.ts` checks the tokens, the gutter, the label, selected text,
  and the editor's active line and selection (plain text 4.5:1; tokens keep their colour under a
  CodeMirror selection, so they get the 3:1 floor there). Inline code in prose stays on `bg-muted`
  and follows the page theme.
- **Editor.** `challenge/code-editor.tsx` builds `codeSurfaceTheme` and its highlight style from
  the same `--code-*` and `--shiki-*` variables (background, gutter, active line, selection,
  caret); its host element carries `.code-surface`, so it matches every code block.
  `challenge/console-panel.tsx` is a dark terminal on the code bar colour directly under the
  editor, with the key-hint strip below it; it keeps its own wrapped, unnumbered `<pre>`. The
  `--shiki-*` entries left in `:root` and `.dark` now only colour the "Calls" text in the
  challenge examples (`challenge/examples.tsx`).

## Source library

- **Tables.** `library_sources` has one row per canonical URL (unique index): `title`, `kind`
  (article, youtube, pdf, inferred from the URL), `domain`, `subjects` (normalized tags, 1 to 8,
  GIN index), `note`, `status`, `origin` (owner, starter_pack, and `research`, reserved for the
  research agent) and `reviewed_at`. `sources.library_source_id` is a nullable link back, indexed,
  `on delete set null`.
- **Reference versus copy.** A library row is a reference. Adding it to a topic calls the normal
  `addUrlSource`, so fetching, the network guard, chunking and citations are unchanged and each
  topic keeps its own copy of the content. The library never fetches a page and never calls a
  model; titles are entered by the owner or come from a starter pack.
- **Review states.** `proposed` (starter pack imports), `approved` (owner adds, and anything the
  owner approves), `rejected` (kept, so a later import or research run does not propose it
  again) and `archived` (hidden everywhere; topic links stay). Only approved entries reach the
  topic picker, the subject list and Start a topic. Adding an existing URL by hand approves it.
- **Canonical URLs.** `lib/library-url.ts` lowercases the host, drops the fragment and tracking
  parameters (`utm_*`, `ref`, `fbclid`, `gclid`), sorts the rest, removes a trailing slash except
  on the root, and turns every YouTube form into the watch URL. The same page added twice is one
  entry.
- **Subjects.** `lib/subjects.ts` normalizes tags ("Web APIs" becomes `web-apis`) and
  `subjectsMatch` ranks entries for a topic by whole-word matches in its title or goal; matching
  entries are "suggested" in the picker.
- **Starter packs.** Checked-in JSON in `apps/web/data/starter-packs/` (validated by
  `lib/starter-pack.ts`, registered in `services/library.ts`). Import adds entries as proposed and
  skips any URL already present in any state, so it is idempotent.
- **Services and actions.** All logic is in `services/library.ts`; `actions/library.ts` is thin.
  Start a topic checks every pick first, then creates the topic; if a source then fails to queue
  the topic is kept (`TopicPartiallyCreatedError`) and the action still opens it.
- **UI.** The library lives in Learn's Sources tab (`/learn?tab=sources`, with `subject`, `q` and
  `status=approved|proposed|rejected`): the filter, cards, review list, rejected list, add a
  source, starter packs and Start a topic. The topic Sources card has "Add from library" and "Save to library", and a source
  with a link shows the badge "In your library".

## Programs and courses

- **Tables.** `programs` (`title`, normalized `subject`, `depth` of overview, working or deep,
  `goal`) and `program_courses` (`program_id` cascade, `position` from 1, `title`, `goal`,
  `topic_id`, `completed_at`). A course is a row first; a topic exists only once it is started.
  `topic_id` is `on delete set null`, unique where not null (a topic is in at most one course), and
  (`program_id`, `position`) is unique.
- **Courses are ordinary topics.** `startCourse` checks the gate and that every picked library
  entry is approved, creates a topic (`overview` is skim, `working` is learn, `deep` is master),
  links it with a conditional `update ... where topic_id is null` (two simultaneous starts leave one
  topic) and adds the picked sources through `addLibrarySourcesToTopic`, so fetching, chunking,
  the concept map, module gates, assessments and review are unchanged. A source that fails to queue
  raises `CourseStartedPartiallyError` carrying the topic id; the action still opens the topic.
- **Course gate.** `lib/course-state.ts` (pure): course 1 is open, course N opens when course N-1
  is completed. States are locked, ready (no topic yet), in-progress and completed. Completion is
  sticky like `path_modules.mastered_at`; a path with 0 modules is never completed.
- **Completion.** `syncCourseCompletion(tx, topicId, now)` runs inside the assessment Pass
  transaction, right after `mastered_at` is set, and writes `completed_at` once when every module of
  the topic's latest path is mastered. The next course is therefore ready in the same request.
  `getProgram` and `listPrograms` also write a missing `completed_at` for a topic that was mastered
  before it was linked (self-healing).
- **Course lock in module states.** `getPathModuleStates` looks up the path's course once and passes
  `courseLockReason` to `decideModuleState`, which locks every unmastered module with that reason
  alone. Start refuses a locked course, so this is a guard against hand-edited data.
- **Started prefix.** Courses with a topic or a completion time are a fixed prefix of the list.
  `updatePlannedCourses` replaces only the tail after it, in one transaction with a two-step
  renumber (temporary negative positions), and refuses an id from the prefix or another program.
- **Deleting.** Deleting a program removes its courses and keeps their topics. Deleting a course's
  topic clears `topic_id`: an uncompleted course returns to ready, a completed one stays completed.
- **Reads.** `loadDetails` builds every program with a fixed number of queries and one
  `listTopicProgress()` call (no per-course reads). `getProgramsForToday()` gives Today the
  startable courses and each course topic's program label from one read; Today shows a
  "Start Course n: title" step after review, continue and refresher.
- **UI.** Programs are listed in Learn (`/learn?show=programs`); `/programs/new` (prefilled by
  `?subject=` from the Learn add box) and `/programs/[id]` (courses, start with a library picker,
  edit planned courses, settings) keep their routes. Topic pages show their course context
  (`getCourseContextForTopic`). Action ids travel as hidden form fields.
- **Depth hours** (10, 40, 100) are labels for hand-made programs; a drafted program uses them as
  its hour budget (plus or minus 30%), and its courses carry their own `hours`.

## Learn hub and intake

- **One place for content.** `/learn` replaces the Programs, Topics and Library list pages, which
  are deleted. `next.config.ts` redirects the exact paths `/topics` to `/learn`, `/programs` to
  `/learn?show=programs` and `/library` to `/learn?tab=sources` with 307 (not permanent), and the
  query string passes through, so old bookmarks keep their filters. Detail and create pages
  (`/topics/[id]/...`, `/sources/[id]`, `/programs/[id]`, `/programs/new`) are unchanged.
- **Page.** `app/learn/page.tsx` reads `tab=learning|sources`, `show=all|programs|topics` and the
  Sources params from the URL; tabs and filters are links, so refresh and back keep the view. The
  Learning tab lists programs and standalone topics (course topics sit under their program, never
  as rows of their own) with a next step and a mastered meter, a "Being built" strip for sources
  still ingesting or ready to generate, and up to four unused approved library entries as
  suggestions. The Sources tab is the old Library page, built from the same components.
- **Data.** `services/learn.ts` `getLearnHub({ clock, plan })` composes existing reads only
  (programs, topics, topic progress, the Today next-step glue, the library). Today passes the plan
  input it already read so those reads are not repeated.
- **Add box.** `components/learn/add-box.tsx` is one labelled textarea (the `N` hotkey focuses
  it) plus an "Add a file" button. On input it runs `classifyIntake` (`lib/intake.ts`, pure, the
  single detector) and previews the kind, a provisional title, the shapes `shapesFor` allows (topic,
  program, or a disabled "Coming next" course companion) and a depth. A playlist offers nothing to
  build yet. Forms use `submitKeepingValues`, so a failed start keeps what was typed.
- **Starting.** `services/intake.ts` turns a link, a paste or an upload into a new topic plus its
  source in one call (`startTopicFromLink`, `startTopicFromPaste`, `startTopicFromUpload`; a
  failed source add deletes the new topic, so no empty topic is left) and a subject into a quick
  topic (`startTopicFromSubject`). Thin callers: `actions/intake.ts` and the multipart route
  `POST /api/learn/upload`. The program shape is only a link to `/programs/new?subject=`. Nothing
  here calls a model; generation still waits for Generate.
- **Provisional title.** A topic started from the add box gets `provisionalTitle(kind)`. After
  ingestion (`ingest/pipeline.ts`), one guarded UPDATE renames it to the extracted title, only
  while the topic still has the provisional title and this is its only source. The provisional
  title is recomputed from the source, so no column stores it. The needs-transcript path renames
  too, from the video title, outside the transaction and without failing ingest.

## Course companion

- **Site adapters.** `packages/course-sites` (TypeScript source, no dependencies, consumed like
  `contracts`, siblings imported with `.ts`) defines `CourseOutline`, `CourseSiteAdapter`
  (`matchCourseUrl`, `parseOutline`), `adapterForUrl` and `OutlineParseError`. The master.dev
  adapter parses a DOM `ParentNode`: JSON-LD for the title, instructor and length, the
  `Course-TOC` markup for sections and lessons. The server passes a jsdom document; the later
  extension import will pass `DOMParser` output. Lesson links off the course's origin or outside
  its path are dropped. Limits: 30 sections, 300 lessons. The adapter is pure, so `lib/intake.ts`
  imports it: an adapter-matched URL classifies as `course-outline` with `site`, and its
  `companion` shape is available and the default.
- **Data.** Migration `0009` is additive: `programs.companion_site` and `companion_url` (unique
  where set; a program is a companion when it is set), and `program_lessons` under each
  `program_courses` row (position, title, url, description, start and end seconds, `watched_at`).
  The transcript columns (`transcript_status`, `transcript`, `captured_at`, `source_id`) are
  reserved for the transcript import and unused.
- **Import.** `services/companion.ts` `startCompanionFromUrl` looks up `companion_url` first (an
  existing program returns at once, no fetch), else makes one guarded `fetchHtml` of the public
  page, parses it and calls `createCompanionProgram`, which validates the outline again and
  inserts the program, one course per section and the lessons in one transaction. Subject: the
  one given, else the outline's subject hint, else "general". No model call.
- **Gate.** `lib/course-state.ts` `decideCourseState` takes `companion: { lessonCount,
  watchedCount }`. A companion section is locked while the previous section has no topic and no
  `completedAt` ("Start Section n: title first.", so the started prefix still holds), and while
  lessons are unwatched ("Watch the k remaining lessons in this section first."). Ordinary
  programs are unchanged. Watched marks can be cleared; a started section stays started.
  `updatePlannedCourses` refuses companions: their sections come from the outline.
- **Starting a section.** `startCourse` needs no library pick for a companion. It creates the
  topic and one paste-origin outline source (markdown: one `## Lesson n` heading per lesson, with
  its length and description; `meta.companion.kind = "outline"`), plus any library sources
  picked. `ingest/extract.ts` sends outline sources to `chunking/outline.ts`, one chunk per lesson
  with a heading anchor; other pastes chunk as before. The provisional-title rename does not touch
  it.
- **Generation.** For a topic with an outline source, `generation/context.ts` loads
  `prompts/companion/outline-note-v1.md` and every stage appends it to the user message only; the
  system prompt and `--json-schema` stay byte-identical, so caching holds (the quality run's
  learning path call read 7,142 cached tokens). A two-lesson section gave 14 concepts, 21% beyond
  the source, each citing a lesson chunk. See `docs/PROMPTS.md`.
- **UI.** The Learn add box classifies the URL without fetching it, so its companion preview
  names the site ("master.dev course"), says what a companion is, and asks for a subject
  (optional; empty means the outline's hint) and a depth. "Build the companion" calls
  `startCompanionFromUrlAction`, which fetches and lands on the new program page. The program page shows each
  section's lessons with a Watch link, a Watched toggle and "Mark section watched", and hides the
  planned-course editor. Learn lists companions with the kind "Companion" and "N of M watched";
  a companion section's topic breadcrumb reads "Learn / program / Section n".

## Auto-drafted programs

- **Tables (migration 0010, additive).** `program_drafts`: normalized `subject`, `depth`,
  `intake` jsonb (`knows`, `purpose`, `purposeNote`, `hoursPerWeek`), `research_enabled`, `status`
  (`draft_status`: queued, researching, drafting, ready, failed, accepted, discarded), `research`
  and `draft` jsonb (the validated draft, then the owner's saved edits), `redrafts` jsonb (courses
  being redrafted or failed), `error`, `prompt_versions`, `accepted_program_id` (set null on
  delete). `program_replans`: `program_id` and `after_course_id` (both cascade), `status`
  (`replan_status`: queued, running, ready, failed, accepted, dismissed), `proposal` jsonb,
  `error`, `decided_at`, with a unique index on `after_course_id` where status is not failed (one
  check per completed course). `program_courses` gains `objectives` jsonb, `hours`, `why_here` and
  `planned_source_ids uuid[]`; `programs` gains `goal_checks` jsonb and `drafted_from` (set null on
  delete).
- **Shapes.** Four schemas, separate from the topic envelope (its byte-identical `--json-schema`
  keeps topic generation cached): `program-research`, `program-draft`, `course-redraft`,
  `program-replan`. Semantic checks live in `packages/contracts/src/program-draft.ts`:
  `checkProgramDraft`, `checkCourseRedraft`, `checkProgramReplan` for model output (course count
  and hour band by depth, one capstone and it is last, backward prerequisites, unique titles,
  verb-first objectives from `lib/objective-verbs.ts`, library ids and research urls only from
  what was supplied, replans touching only unstarted courses), and `analyzeProgramDraft` for owner
  edits, which splits errors (block saving) from warnings (never block).
- **Calls.** `server/drafting/calls.ts` builds and runs the four calls through `validatedCall`
  (Ajv, semantic checks, one retry with the errors); `server/drafting/prompts.ts` builds the
  prompt blocks. All four share `prompts/program-system/v1.md` and use `CLAUDE_MODEL_GENERATION`.
  Intake answers and redraft instructions are stripped of angle brackets and wrapped in a
  `<learner>` data block.
- **Tool policy.** `buildCliArgs` sends `--tools ""` for every call except research, which sends
  `--tools WebSearch,WebFetch --allowedTools WebSearch,WebFetch` (checked against `claude --help`,
  CLI 2.1.354) and uses `CLAUDE_RESEARCH_TIMEOUT_MS` (900000). `RESEARCH_TOOLS` is the whole
  allow-list; `test/cli-tools.test.ts` proves the default args are unchanged and that only
  `calls.ts` passes tools.
- **Jobs.** Queues `draft-program { draftId }`, `redraft-course { draftId, index, instruction? }`
  and `replan-program { replanId }`. Only transient CLI errors retry; validation failures fail at
  once. The startup sweep (`sweepOrphanedDraftJobs`) cancels their active jobs and fails rows
  left in researching, drafting or running with "Interrupted; try again"; they are never
  re-queued, because each call is owner-pressed.
- **Draft service** (`services/program-drafts.ts`). `createDraft` refuses a third active draft
  (`MAX_ACTIVE_DRAFTS` 2). `runDraft`: research (if enabled), then each source url canonicalized,
  dropped if invalid, rejected or archived, link-checked with one guarded `fetchHtml` (10 s, at
  most 20, 3 at a time), and survivors inserted with `addLibrarySourceDetailed({ origin:
  "research", status: "proposed" })`, reusing existing canonical urls; then the draft call with
  the approved library for the subject (at most 40) and existing program titles. `getDraft`,
  `saveDraftEdits`, `redraftCourse` (replaces one course, keeps the rest), `retryDraft`,
  `acceptDraft` (creates the program through the shared insert with `goal`, `goal_checks`,
  `drafted_from` and per course `objectives`, `hours`, `why_here` and `planned_source_ids`,
  proposed ones included) and `discardDraft`. Library services still never call a model or fetch.
- **Starting a drafted course.** The picker preselects the planned sources that are approved now
  and says "Approve in Sources to use" for the rest; only approved sources reach a topic.
- **Replan service** (`services/program-replans.ts`). `requestReplan` only for a completed course
  of a drafted, non-companion program with an unstarted course after it. `runReplan` builds a
  read-only mastery summary of the completed courses (each concept's score, needs-work flag,
  assessment attempts and Not Yet count; weak means below `WEAK_SCORE` 0.7 or needs work) plus the
  planned tail and the depth budget, then calls and validates. `acceptReplan` re-resolves every
  change against the program as it is now, refuses with "The program changed since this check;
  run it again." if a named course has started or is gone, and applies the new tail through
  `updatePlannedCourses` in one transaction. `dismissReplan` records the decision. Mastery is
  never written.
- **Hand edits keep drafted fields.** `updatePlannedCourses` updates `objectives`, `hours`,
  `why_here` and `planned_source_ids` only when given; Edit courses sends titles and goals, so a
  kept course keeps them and a hand-added one gets none.
- **Reads for the UI.** `getLearnHub().building` includes drafts that are queued, researching,
  drafting, ready or failed (`kind: "draft"`, `draftId`, href `/programs/drafts/<id>`, no
  `topicId`). `getTodayPlanInput` adds ready `drafts` and ready `replans` with at least one change;
  `planToday` turns the first of each into `review-draft` and `review-replan` steps after
  start-course and before watch-lesson, inside the three-step cap. The program page decides its
  Plan check panel with the pure `decidePlanCheck` (`lib/plan-check.ts`).
- **UI.** `/programs/new` is a wizard (`?step=1` subject and depth, `?step=2` the intake,
  `?mode=manual` the old `ManualProgramForm`); the Learn add box's Program shape opens step 2.
  `/programs/drafts/[id]` shows the stage while running (refreshing every 5 s) and the review when
  ready (`components/programs/draft-*.tsx`; the pure `draft-edit.ts` renumbers prerequisites on
  every move, removal and addition). The program page shows the done-when checks, each course's
  objectives and hours, and `components/programs/replan-card.tsx`.

## Project challenges

- **Tables (migration 0011, additive).** `program_courses.kind` (`core` or `capstone`, default
  `core`), backfilled for drafted programs by matching the draft's capstone course title;
  `acceptDraft` writes it from now on. `course_projects`: one per course (`course_id` unique,
  cascade), `program_id`, `kind` (`course` or `capstone`), `status` (`project_status`: generating,
  ready, failed), `brief` jsonb, `difficulty` (`project_difficulty`: newbie to guru), `met_at`
  (sticky, the first Met review), `error`, `attempts`, `prompt_version`, `model`.
  `project_submissions`: `repo_owner`, `repo_name`, `ref`, `commit_sha`, `is_private`, `live_url`
  (https, never fetched), `note`, `status` (`submission_status`: queued, fetching, reviewing,
  ready, failed), `manifest` and `bundle` jsonb (the record of what was sent), `review` jsonb,
  `verdict` (`met` or `not_yet`), `required_met`, `required_total`, `viewed_at`, with a partial
  unique index on `project_id` while queued, fetching or reviewing (one submission in flight).
- **Tables (migration 0012, additive, nullable).** `course_projects.concept_keys` jsonb
  (`{ "c1": "<concept uuid>", ... }`, the keys the current brief was written with, stored in the
  same update as the brief and replaced on regenerate); `project_submissions.evidence_applied_at`,
  `evidence_concepts` (how many concepts it updated) and `evidence_skipped` (`same_commit`).
- **Shapes.** `schemas/project-brief.schema.json` and `project-review.schema.json`, separate from
  the topic envelope and the drafting schemas. `packages/contracts/src/project.ts` holds
  `checkProjectBrief` (story ids `s<n>`, required and Bonus counts by kind, difficulty by kind and
  depth, hours against the course, plain filenames, a safe wireframe, no dashes, and with
  `conceptKeys` every story tag one of the offered keys, a hard error, as is any tag when none
  were offered; `projectBriefNotes` reports an untagged required story as a soft note recorded in
  `attempts`, never a failure),
  `checkProjectReview` (one result per story, `met` cites evidence, paths and line ranges inside
  the sent bundle, at most 5 improvements) and `isSafeWireframeSvg`; `contracts/project` is the
  client-safe export.
- **Calls.** `server/projects/calls.ts` runs the brief (generation model) and the review
  (`CLAUDE_MODEL_REVIEW`) through `validatedCall` with one retry, sharing
  `prompts/project-system/v1.md`, and passes no tools (`--tools ""`; `cli-tools.test.ts` checks
  it). `server/projects/prompts.ts` builds the blocks: the bundle goes in as
  `<file path lines>` elements with numbered lines, marked as data. The brief prompt (v2) gets a
  `<concepts>` block of short keys (`c1`..`c40`) with names: a course project offers its topic's
  concepts, ordered by difficulty then name; a capstone (ordinary or companion) takes them
  round-robin per course in course order so each course is represented; a topicless course offers
  none, so its stories carry no tags. A companion final brief adds `companion_note` to the brief
  user message only; the system prompt and `--json-schema` stay byte-identical.
- **Repo fetch** (`server/projects/repo.ts`). Accepts only `https://github.com/<owner>/<repo>`
  (optional `/tree/<branch>`), with owner, repo and ref checked by regex. `gh api` checks access and
  size (refuses over `PROJECT_REPO_MAX_MB`), resolves the commit once and downloads the tarball at
  that sha into a fresh temp dir; the system `tar` extracts it; a walk with `lstat` skips
  symlinks and re-checks every path stays inside the dir; the dir is removed in `finally`. Only
  `gh` and `tar` run, through `execFile` with argument arrays, no shell, a timeout and a minimal
  env (`GH_PROMPT_DISABLED`, `GIT_TERMINAL_PROMPT=0`, `NO_COLOR`, plus HOME and PATH for the
  keyring login; `LOOPWISE_GH_PATH`). Selection skips noise directories, lockfiles, binaries,
  minified files and files over 100 KB; drops secrets files by name; redacts secret-looking values
  to `[redacted]`; takes README, then manifests and config, source, tests and the rest, up to
  `PROJECT_REVIEW_MAX_FILES` and `PROJECT_REVIEW_MAX_BYTES`. The manifest lists sent paths and
  sizes plus skipped counts by reason and the redaction count, never a value. Nothing from the
  repo is executed. The executor is injectable for tests.
- **Service** (`services/projects.ts`). `requestProjectBrief`, `retryProjectBrief`,
  `regenerateProjectBrief` (only while no submission exists) refuse any companion section but the
  last ("Companion programs have one final project, after the last section."), a companion final
  project before its last section has started, locked courses and a brief in flight, and enqueue `generate-project-brief`; the job writes the brief only while the
  row is `generating`. `submitProject` validates the address, refuses a second in-flight
  submission, inserts `queued` and enqueues `review-project-submission`; `runProjectReview` fetches,
  stores the manifest and bundle, reviews, and in one transaction writes the review, the verdict
  from `decideVerdict` (`lib/project-verdict.ts`: Met iff every required story is `met`), the
  counts, then `applyReviewEvidence` (every ready review, Met or not), and on Met `met_at` once
  and `syncCourseCompletionForCourse`. `retrySubmission` and
  `markReviewViewed` (the project page calls it when it renders a ready review). Views never carry
  file contents; evidence links come from `githubBlobUrl` at the stored sha.
- **Mastery evidence** (`services/project-evidence.ts`, pure mapping in `lib/project-evidence.ts`).
  Inside the review transaction, `applyReviewEvidence` locks the submission row (`FOR UPDATE`) and
  does nothing if `evidence_applied_at` is set (`already_applied`). If another submission of the
  same project and `commit_sha` already produced evidence for at least one concept
  (`evidence_concepts > 0` and `evidence_skipped` null), it records `evidence_concepts = 0` and
  `evidence_skipped = 'same_commit'`. An earlier review of that commit that scored nothing (for
  example every story `cannot_tell`, or no tagged stories) does not block a later one. Otherwise `storyConceptScores` scores each REQUIRED, tagged
  story (`met` 1, `partly` 0.5, `not_yet` 0; `cannot_tell`, Bonus and untagged stories skipped) and
  averages per concept, so a concept tagged by three stories gets one attempt; keys that map to a
  deleted concept are dropped. Each concept goes through `applyAttemptToMastery` (the owner's
  `computeMastery`, unchanged), which already skips `reps` and `last_reviewed_at` for enrolled
  concepts and never writes `due_at`, `stability` or `difficulty`. It writes no `attempts` rows, so
  module gates, assessments, `MASTERY_REQUIRE_WRITTEN` and the min-days rule never see it. A failed
  review applies nothing; its retry applies once when ready. Views: `StoryView.concepts`
  (names only, resolved from `concept_keys` and still existing concepts; the `c1` keys never
  reach a view or the client) and
  `SubmissionView.evidence` (`{ applied, concepts, skipped }`).
- **Companion final project.** One `course_projects` row, `kind = 'capstone'`, on the LAST
  section's `program_courses` row, so the `course_id` unique index holds and no course row is added
  (a new row would have changed the companion gate, section numbering and the
  `updatePlannedCourses` refusal). `companionFinalProjectState(sections)` in `lib/project-view.ts`
  is `available` once the last section has a topic or `completed_at`, else `locked` with "Start
  Section n: title first." It is never a gating fact: companions stay out of `decideCourseState`'s
  `project` input, `syncCourseCompletion` and `healCompletion`, and `course-state.ts` is unchanged.
  `ProjectSummary` and `ProjectView` carry `companionFinal` (and the summary `lockedReason`).
- **Gate.** `decideCourseState` takes `project` (`CourseProjectGate`): for every course of an
  ordinary program a Met review is also required, a fully mastered course without one stays
  in-progress with `projectGateReason`, and a course with no topic completes on a Met review
  alone. Companions pass none and keep their rule; `completed_at` stays sticky.
  `syncCourseCompletion` (assessment Pass), `healCompletion` (reads) and the new
  `syncCourseCompletionForCourse` (review finish) apply the same rule. `services/project-gate.ts`
  reads the gate facts and card summaries in a fixed number of queries, so `programs.ts` has no
  cycle with `projects.ts`.
- **Jobs.** Queues `generate-project-brief { projectId }` and `review-project-submission
  { submissionId }`. The startup sweep (`sweepOrphanedProjectJobs`) cancels their active jobs and
  fails rows left `generating`, `queued`, `fetching` or `reviewing` with "Interrupted; try again",
  never re-queueing.
- **Reads for the UI.** `getProgram` gives each course `kind` and a `project` summary
  (`ProjectSummary`: kind, state, title, difficulty, stories met, unviewed review, href).
  `getProjectsForToday` gives `TodayProject` rows (with `modulesMastered`, `hasTopic` and
  `companionFinal`; a companion final project comes only once available, with `modulesMastered`
  false);
  `pickProject` in `planToday` makes at most one `project` step: a blocking project (every module
  mastered, not Met) right after review, its own unopened review standing in for it; otherwise an
  unopened review or a project to work on after the plan check, inside the three-step cap. A
  companion final project is never blocking (`isBlocking` also checks `companionFinal`), counts as
  workable even with no brief, and its step carries `kindLabel: "Final project"`, the title "Work on
  your final project: X" and the program title alone as its place; watch-lesson steps stay after
  the cap. Today's
  start-course step and `listStartableCourses` skip a ready course once its project row exists
  (the project step covers it); the program page still offers Start on that course. Learn's
  Being built lists briefs being written and reviews running (`kind: "project"`, href only).
- **UI.** `/programs/[id]/courses/[courseId]/project` (not a focus route; `components/projects/*`):
  header with difficulty, the brief through `renderLessonMarkdown`, stories, asset tabs (Copy via
  `CodeBlock`, Download via a client Blob), the wireframe as an `<img>` data URI only, the submit
  form (`submitKeepingValues`), the review with evidence links and "What was sent", and the
  history. The program page shows `components/programs/course-project.tsx` on each course card,
  and the topic page shows `ProjectCard`. Stories show an "Exercises" line of concept chips; a
  ready review shows its evidence line. On a companion program page, `ProgramCourses` adds a
  Final project row after the last section (`companionFinalProject(courses)`), continuing the
  section path: the locked reason in a lock strip, or `CourseProject` with `showKind={false}`;
  `awaitsProject` ignores it, so no section reads "Project to finish".

## Lessons and the reading gate

Each unlocked module gets 2 to 6 Claude-written lessons before any testing. It is one lazy stage per
module (`ensureLessons`, queue `generate-lessons`, `runLessons` in `generation/module-stages.ts`,
`persistLessons` in `generation/persist.ts`), run the first time the module is viewed, on the
generation model.

- **Envelope.** The call reuses the shared envelope schema with a fourth member, `lessons`, so the
  cached prefix still hits. Exactly one member is filled. `schemas/lessons.schema.json` and
  `validateLessons` (concept coverage, allowed anchors, titles unique, a section needs an anchor
  unless `beyond_source`) back the usual single retry.
- **Grounding.** Lessons cite the topic's chunks where the sources cover the point and may teach from
  general knowledge, labelled "Beyond the source". Anchors are stored as chunk uuids.
- **Tables.** `module_lessons` (status per module, like `study_guides`), `lessons` (one row per
  lesson, payload jsonb, unique on module and position) and `lesson_reads` (write once).
  Persisting replaces the module's lessons in one transaction only while `module_lessons` is still
  generating, so a late duplicate job never wipes read marks.
- **Gate.** Pure `decideReadingGate` (`lib/reading-gate.ts`) closes while generating, failed or
  unread. `requireLessonsRead` enforces it in quiz view and submit, practice start and answer, code
  run and check, and assessment start. Review and the study guide are not gated, and a module with
  `mastered_at` set is exempt, so a passed module never re-locks. Answering and submitting an assessment already in progress is deliberately not gated; only `startAssessment` is.
- **Next step.** `decideNextStep` has a `read` kind ahead of practise and study; Today takes minutes
  from `lessonMinutes` (`lib/lesson-minutes.ts`: prose at 200 words per minute plus 4 seconds per
  code line, rounded up, clamped 2 to 30), computed at read time because the model's
  `estimated_minutes` ran about 3x too long. The stored value is only a fallback.
- **Quizzes use lessons.** The lesson outline goes into the quiz and practice-targeted user message
  only, never the system prompt or the assessment.
- **Rendering.** Lesson markdown is rendered on the server (`lib/lesson-markdown.ts`, code through
  `server/highlight.ts`, no raw HTML).

## Tests and the test database

- **Separate database.** `apps/web` tests run only against `loopwise_test` on the same Postgres
  server. `test/db-url.ts` works out the URL: `TEST_DATABASE_URL` if set, else `DATABASE_URL` (or
  the default) with the database name turned into `<name>_test`. `vitest.config.ts` sets
  `test.env.DATABASE_URL` to it, so every worker reads it before any import of `server/db/client`,
  and pg-boss queues in tests land in that database's `pgboss` schema.
- **Bootstrap.** The vitest `globalSetup` (`test/global-setup.ts`) connects to the `postgres`
  maintenance database, creates the test database if missing (the name must match
  `^[a-z0-9_]+_test$` before it is used as an identifier) and applies the Drizzle migrations.
- **Guard.** `server/db/guard.ts` `assertSafeTestDatabase(url)` throws `Refusing to run tests
  against "<name>": tests need a database whose name ends in _test`. `server/db/client.ts` calls it
  whenever `process.env.VITEST` is set; `test/test-db-guard.test.ts` proves it. The same guard
  stops any vitest-based script from writing to the dev database, so seed browser-check fixtures
  there with id-scoped SQL instead.
- **CI** uses `POSTGRES_DB: loopwise_test` and points `DATABASE_URL` at it; the migrate step and the
  global setup then find it present and current.
- **Shared within a run.** Test files still run in parallel against one test database, so tests
  scope their assertions and cleanup to their own fixture ids (because of other test files, no
  longer because of the owner's data).
- **Out of scope.** `pnpm dev`, the worker and `pnpm smoke` use the dev database on purpose. The
  packages (`contracts`, `runner`, `course-sites`, `extension`) have no database.
- **Statement log.** `docker-compose.yml` runs Postgres with `log_statement=mod`, so every INSERT,
  UPDATE, DELETE and DDL statement is in the container log (`docker compose logs postgres`).

## Claude API usage

- Use structured outputs or tool use to get JSON, and validate against `schemas/`.
- Keep the model name in config, not in code. Check docs.claude.com for current models.
- Cache the source chunks across stages (prompt caching).
- Log every generation: prompt version, model, tokens, latency, validation result.

## Proposed stack (not decided)

Laravel 12 + Inertia + React/TypeScript, Postgres (pgvector optional for search across chunks),
Redis queues with Horizon, and the Anthropic PHP SDK or plain HTTP. See `DECISIONS.md`.
