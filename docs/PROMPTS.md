# Prompt design

One section per generation stage. In the app, each becomes a versioned file in
`prompts/<stage>/v<N>.md`. Every stage gets the relevant source chunks with their anchors,
and must cite anchors in its output.

## Shared system preamble

> You are building learning material from the source text provided. Use only what the source
> supports. Cite the chunk anchor for every fact, question and answer. If something useful goes
> beyond the source, put it under `beyond_source: true`. Return JSON that matches the given schema
> and nothing else.

**The `beyond_source` rule.** Concepts, quiz items and projects that go past what the source says
set `beyond_source: true` (the default is `false`). They still cite the nearest related chunk in
`anchors`, because every schema requires at least one anchor; the flag tells the learner the source
does not fully back the item. Never set it to hide a missing citation on something the source does cover.

**Schemas and validation.** Each stage's schema is dereferenced into one self-contained object
(`dereferenceFor` in `packages/contracts`). All generation stages pass the same envelope to
`claude -p --json-schema` (properties `concept_map`, `learning_path`, `quiz`, `study_guide`; the
stage prompt names the one to fill), because a schema that changes per stage defeats the CLI's prompt
cache. Assessments and targeted practice fill `quiz`, so they need no slot of their own. Adding
`study_guide` (mastery gates) changed the envelope bytes once: the first call per topic after that
change writes a new cache entry instead of reading the old one, and later calls read it again. Only
ever append slots, and only when a new output shape needs one. Object schemas
use `additionalProperties: false`, so output may not contain extra keys. After the call, Ajv plus the
semantic checks in `packages/contracts/src/semantic.ts` run, and their error strings are sent back
to the model for one retry.

## 1. Concept map → `schemas/concept-map.schema.json`

Inputs: the chunks, the depth, and an optional learner goal.

Instructions:

- Pull out concepts at a consistent level of detail: things you could be quizzed on, not whole
  chapters or single facts.
- Concept count by depth: skim 5–10, learn 10–25, master as many as the source supports.
- For each concept: a one-sentence summary, difficulty 1–5, the anchors that ground it, its
  prerequisites (concept slugs), and up to 5 common misconceptions with corrections (use `[]` when
  the source gives none; aim for 1–3).
- Edges: `prerequisite`, `related` or `contrasts`. For a `prerequisite` edge, `from` is the concept
  to learn first and `to` is the concept that depends on it. No cycles in prerequisites.

Long sources: run per section to get candidates, then a merge pass that dedupes by meaning and
rebuilds the edges.

## 2. Learning path → `schemas/learning-path.schema.json`

- Sort the concepts by prerequisites (topological order), then group them into modules of 2–5
  concepts.
- Each module has a goal phrased as something the learner can _do_ afterwards.
- Put the hardest concepts late, but never before their prerequisites.

## 3. Quiz → `schemas/quiz.schema.json`

- Mix: about 60% short answer or explain-why, 25% multiple choice, 15% predict or apply.
- Multiple choice distractors come from the concept's misconceptions, not random wrong answers.
- Each item has: the concept slugs it covers, `anchors` (one or more citations, at least 1; use
  several when the answer draws on more than one chunk), the expected answer, and a grading rubric
  (what a full, partial and wrong answer look like). The old single `anchor` field is gone.
- `kind` is one of `short_answer`, `explain_why`, `multiple_choice`, `predict`, `apply`,
  `code_challenge` (section 3e).
- `multiple_choice` items must include `options` (at least 2, exactly one with `correct: true`).
  Other kinds omit `options`.
- Set `beyond_source: true` on an item that tests something the source does not cover.
- No trivia (dates, names) unless the source makes them central.

### 3b. Assessment (reuses `schemas/quiz.schema.json`)

A module assessment is a quiz of fresh questions, generated per attempt, that is never mixed into
practice. Beyond the quiz rules above, `checkAssessmentCoverage(quiz, moduleConceptSlugs)` in
`packages/contracts` enforces:

- Every concept in the module is covered by at least one item, and no item covers a concept from
  outside the module.
- At least 70% of items are written: `short_answer`, `explain_why` or `code_challenge`.
- At most 20% of items are `multiple_choice`, and `multiple_choice` plus `predict_output` together
  at most 30%. `predict_output` (section 3f) is code topics only and does not count as written. The
  rest are `predict` or `apply`.
- Code topics (the topic has a code language): at least 1 and at most 40% of items are
  `code_challenge`. Non-code topics: none.

Run it together with `checkQuiz` (citations, multiple-choice structure) and `checkCodeChallenges`
(section 3e). Pass the topic's code language as `checkAssessmentCoverage(quiz, slugs, { topicLanguage })`;
leave it out (or `null`) for a non-code topic. The error strings are retry-ready, e.g.
`only 3 of 7 items are short_answer, explain_why or code_challenge; at least 70% must be written`.
The thresholds are exported as `ASSESSMENT_MIX`.

Prompt: `prompts/assessment/v1.md`, stage `assessment`, queue `generate-assessment`. The app adds:

- Item count by depth (`generation/module-checks.ts`): skim 1 per concept (at least 4), learn 2 per
  concept, master 3 per concept. Up to `max(2, ceil(n/2))` extra items are accepted, so a near miss
  does not cost a retry.
- An "already seen" list in the prompt: every question in the module's initial quiz and practice
  sets, plus questions from earlier assessment attempts. `checkNotSeen` rejects an exact repeat
  (case and punctuation ignored) or a rewording with a word-set Jaccard of at least 0.8 (prompts of
  6 or more words), and two items in one set that ask the same thing.
- `beyond_source` is forced to `false`. Items are stored with `mode = 'assessment'` and
  `assessment_id` set, and they are read only through the assessment service, never through
  practice read paths.

### 3c. Study guide → `schemas/study-guide.schema.json`

One per module, cited, describing what the assessment will cover.

- `overview`: two or three sentences on what the module is about.
- `concepts`: one entry per module concept (`slug`, `can_explain[]`, `can_do[]`), each with at
  least one statement. Statements are phrased as "Explain why ..." and "Write ...".
- `key_terms`: `term`, `definition` as the source gives it, `concept` (a module slug), `anchors`.
  `anchors` may be empty only when `beyond_source` is `true`.
- `expect`: the question kinds the learner will see, each with a short description. `code_challenge`
  is allowed, and should be listed only on code topics (a topic with a code language).
- `read`: passages to re-read, each one anchor plus why.

`checkStudyGuide(guide, moduleConceptSlugs, allowedChunkIds)` enforces: every module concept
appears exactly once in `concepts`, no foreign concepts, key terms reference module concepts,
every anchor is a known chunk id, and a term without anchors must be `beyond_source`.

Prompt: `prompts/study-guide/v1.md`, stage `study-guide`, queue `generate-study-guide`. The prompt
includes the assessment's shape (count and mix) so `expect` matches what the learner will see.
Anchors are stored as chunk uuids in `study_guides.guide`.

### 3d. Targeted practice (reuses `schemas/quiz.schema.json`)

Prompt: `prompts/practice-targeted/v1.md`, stage `practice-set`, queue `generate-practice-set`. It
covers both `reason = 'targeted'` (the learner asked for more practice) and `'prescription'`
(remediation after Not Yet); the reason changes one paragraph of the prompt. Rules, checked in
`generation/module-checks.ts` with `checkQuiz` called on only the target slugs:

- Items cover only the set's target concepts (`practice_sets.concept_ids`).
- 3 items per target concept, at least one `explain_why` per concept ("explain it in your own words").
- Wrong options and question focus come from the concept's recorded misconceptions.
- The same "already seen" list and `checkNotSeen` as the assessment.

### 3e. Code challenges (`kind: "code_challenge"` in `schemas/quiz.schema.json`)

Only for topics with a code language (`javascript`, `typescript` or `python`). Tests are **data,
not code**: the generated JSON describes calls and expected values, and a trusted harness in
`packages/runner` runs the learner's code and compares. The model never writes test programs.

**Item shape.** A `code_challenge` item has the usual fields plus a required `code` object (and no
other kind may have `code`). `prompt` states the task and the function signature. `answer` and
`rubric` describe the **explanation** of why the solution works, tied to the concept (for example
"the inner function keeps a reference to `count`"), never the code itself.

```json
"code": {
  "language": "javascript",          // javascript | typescript | python; must equal the topic's language
  "task": "write",                   // write: complete the starter. fix: starter has one planted bug (use a misconception)
  "mode": "function",                // function | stdout
  "entry": "makeCounter",            // top-level function name; "" in stdout mode
  "starter": "function makeCounter(start = 0) {\n  // your code\n}",
  "solution": "function makeCounter(start = 0) { let n = start; return () => ++n; }",
  "examples": [ { "name": "counts up", "args": [], "calls": [[], [], []], "expected": [1, 2, 3], "explain": "Each call adds one." } ],
  "tests":    [ { "name": "independent counters", "args": [], "calls": [[], []], "expected": [1, 2] } ]
}
```

A case (`CodeCase`) is `{ name, args, calls?, expected, explain? }`. `examples` are shown to the
learner and runnable with Run. `tests` are hidden; `name` on a hidden test exists only for
generation errors and is never sent to the learner (hidden tests are reported as "hidden test 3 of
5"). `explain` is optional and only shown for examples. TypeScript types for all of this
(`CodeChallenge`, `CodeCase`, `CodeLanguage`, `CodeMode`, `CodeTask`) and the shared limits
(`CODE_LIMITS`) are exported from `contracts`.

**Harness semantics** (implemented by `packages/runner`; this section is the specification).

Common rules:

- **Fresh state per case.** Every example and every hidden test starts from a fresh evaluation of
  the learner's code (new global scope, nothing carried over), so cases cannot depend on each other.
  Inside one case, global state persists between `calls`.
- **Values are JSON.** `args`, `calls` and `expected` are plain JSON: no `undefined`, `NaN`,
  `Infinity`, functions or class instances. Python `None`, `True`, `False`, `list` and `dict` map
  to `null`, `true`, `false`, array and object.
- **Deep equal.** `got` equals `expected` when both are the same JSON value: arrays element by
  element in order, objects by key set and value (key order ignored), strings and booleans and
  `null` exactly. Numbers are equal when `|a - b| <= 1e-9 * max(1, |a|, |b|)` (`CODE_LIMITS.numberTolerance`),
  so `0.1 + 0.2` equals `0.3`; `-0` equals `0`. Prefer integers in generated cases.
- **Result normalisation.** A JavaScript or TypeScript result is converted with a JSON round trip
  first. If it cannot be converted (a function, `undefined`, a `Promise`, a cycle, `NaN`,
  `Infinity`, a `BigInt`), the case fails with an error such as `returned undefined, not a JSON value`.
  A Python result is converted to JSON in the Python runtime: `tuple` becomes an array, `dict`
  keys must be `str`, `set`, `bytes`, `complex` and custom objects fail with a conversion error,
  `float` `nan` and `inf` fail. The learner's code and the model's reference solution both go
  through this same path, so a solution that returns a tuple where the tests expect an array still
  passes.
- **Entry lookup.** In function mode, `entry` must be a top-level binding after the code runs: a
  `function` declaration, or a `const`, `let` or `var` bound to a function (JavaScript and
  TypeScript), or a top-level `def` (Python). It must be a function; otherwise the case fails with
  `entry 'makeCounter' is not defined` or `entry 'makeCounter' is not a function`.
- **Async is not supported.** A `Promise` or coroutine result fails the case.
- **TypeScript** is transpiled by stripping types (no type checking), then runs as JavaScript.

`mode: "function"`:

1. Evaluate the learner's code, then compute `result = entry(...args)`.
2. If `calls` is **absent**: compare `result` with `expected`.
3. If `calls` is **present**: `result` must be a function, and each `calls[i]` (an array of
   arguments) is passed to it in order: `got[i] = result(...calls[i])`. The array `got` is compared
   with `expected`, which must have exactly `calls.length` entries. This covers closures, factories
   and stateful objects. An empty `calls` array is not allowed.
4. An exception thrown at any step fails the case; the error is reported as the first line of the
   message plus a line number, never a host path.

`mode: "stdout"`: the program is the whole learner's code, run with no arguments and no input.
`entry` is `""`, every case has `args: []` and no `calls`, and `expected` is an array of strings,
one per output line.

- Captured output is what the code writes through `console.log`, `console.info` and
  `console.debug` (JavaScript, TypeScript) or `print` (Python), each call ending in a newline.
  JavaScript joins the arguments of one call with a single space: strings as they are, numbers,
  booleans, `null` and `undefined` as `String(x)`, arrays and objects as `JSON.stringify(x)`.
- The text is split on `\n`. Trailing whitespace on each line is trimmed, and trailing empty lines
  are dropped. `expected` is normalised the same way. The two arrays must then be equal line by line.
- A stdout challenge takes exactly **one** example and **one** hidden test, because a program with
  no input has one output. The example's `expected` is the complete output, the same as the hidden
  test's: the runner compares a stdout example for equality, so a partial example (only the first
  lines) would fail even for a correct program. The generation prompt asks for the complete output.

**Limits** (`CODE_LIMITS`): 2 s CPU per case, 6 s per full submission, 64 MB memory, 10 KB of
captured output, 20 KB per code string (learner code, starter and solution), 4 KB of JSON per case.
Function mode takes 1 to 3 examples and 3 to 8 hidden tests.

**Static checks** (`checkCodeChallenges(quiz, { topicLanguage })`, run after Ajv, before the
sandbox verification):

- The language equals the topic's code language; a topic with no code language allows no challenges.
- `code` appears on `code_challenge` items only, and is required there.
- Function mode: `entry` is a valid identifier for the language (Python has no `$`) and appears as
  a whole word in both the starter and the solution. stdout mode: `entry` is `""`.
- Starter and solution are not blank, are within 20 KB, and differ (ignoring whitespace), for both
  `write` and `fix` tasks.
- Example and test counts as above. Every example and hidden test has a name, and they are
  pairwise distinct (arguments, calls and expected compared as JSON, object key order ignored).
  Hidden test names are distinct. stdout challenges are exempt from distinctness (see above).
- Each case is plain JSON within 4 KB; stdout cases have no `args` or `calls` and an array of
  strings as `expected`; function cases with `calls` have exactly one `expected` entry per call.
- The `answer` is prose about why the solution works, not the solution code or a lone code block.

**Sandbox verification** (outside contracts, in the generation worker): the reference solution
must pass every example and hidden test, and the starter must not pass all of them. Failures are
fed to the model for the one retry, e.g. `item q3: reference solution fails hidden test 2: expected
[1,2] got [1,1]`.

**Prompt rules** (quiz, assessment and targeted practice, prompt version v2): on a code topic,
include challenges for concepts that can be practised in code (initial practice quiz: 1 or 2 per
module; targeted sets: at least 1; assessments: the mix rule in 3b). Give each challenge a clear
task statement with the signature, examples that teach, hidden tests that cover edge cases the
examples do not, a minimal idiomatic reference solution, and an explanation rubric about why it
works. Fix tasks plant a bug taken from a misconception. Every multi-line code sample anywhere in
the output goes in a fenced block with a language tag.

**Generation** (prompt versions `quiz/v2`, `assessment/v2`, `practice-targeted/v2`, all with the
shared partial `code-challenges/v1`, and `system/v2` for the fenced-code rule; v3 of the three
stage prompts adds the `predict_output` slot, see 3f):

- The partial is filled into the stage prompt's `{{code_challenges}}` placeholder with the topic's
  language and the stage's count rule. Topics without a code language get a fixed "no code
  challenges" paragraph instead, and the prompt version then omits `code-challenges/v1`.
- Counts enforced in code (`generation/code-prompts.ts`): initial quiz 1 or 2; targeted and
  prescription sets at least 1 and at most one per target concept; assessments at least 1 and at
  most 40% (the contracts mix rule). The prompt states the same numbers.
- Order of checks per call: Ajv, `checkQuiz`, the stage's coverage and count checks,
  `checkCodeChallenges`, then `verifyCodeChallenges` (`generation/verify-code.ts`) in the worker's
  sandbox pool. All of their errors go into the one retry together.
- Verification runs the reference solution and the starter against every example and hidden test.
  Errors read like `item p3: the reference solution fails hidden test 1 ('starts from 10'): expected
[11,12] got [11,11]`, `item q4: the starter already passes every example and hidden test`, or
  `item q4: the starter code does not load (...)` (a starter must run, for example with `pass` in
  Python, and fail the tests). A sandbox fault (pool shut down, queue full) fails the stage instead
  of spending the retry.
- `toLearnerView` adds `code: { language, task, mode, entry, starter, examples, hiddenTestCount }`
  and never the solution, the hidden tests or their names.

**Scoring** (not part of the contract): hidden test pass fraction and the graded explanation are
combined by the app; see the code challenges plan.

**Envelope note.** Adding `code_challenge` and the `code` object changes the bytes of the `quiz`
schema inside the shared envelope, so the first call per topic after this change re-writes the
prompt cache; later calls hit it again.

### 3f. Predict the output (`kind: "predict_output"` in `schemas/quiz.schema.json`)

Code topics only. The model writes a short program and the exact lines it prints; the sandbox runs
the program and the item is stored only if the real output matches. The learner types the exact
output and is graded by comparison, with no grading call.

```json
"kind": "predict_output",
"prompt": "What does this program print?",
"predict": {
  "language": "javascript",          // must equal the topic's code language
  "program": "function make() {\n  let n = 0;\n  return () => ++n;\n}\nconst c = make();\nconsole.log(c());\nconsole.log(c());",
  "expected_output": ["1", "2"]      // one entry per printed line
},
"answer": "Both calls share the one captured n, so it prints 1 then 2."   // explains WHY; shown after the attempt
```

- `predict` is required on `predict_output` items and forbidden on every other kind. `options`
  is forbidden on `predict_output`. `answer` explains why the program prints that, with `anchors`
  as for every item, and `rubric` is a single criterion naming the idea being tested.
- **Limits** (`PREDICT_LIMITS`): program at most 2 KB and 25 lines; `expected_output` 1 to 8
  lines of at most 160 characters; no line may contain a line break.
- **Deterministic and input-free.** The program prints only through `console.log` (JavaScript,
  TypeScript) or `print` (Python). `checkPredictOutputs` rejects these tokens as likely
  nondeterministic or needing input: `Math.random`, `Date`, `performance`, `input(`, `prompt(`,
  `random`, `time.`, `datetime`, `setTimeout`, `setInterval`, `await`, `async`, `process.argv`,
  `process.env`, `process.stdin`, `os.environ`, `os.urandom`, `os.getpid`. When an error is the
  point of the question, catch it and print `e.name` (or `type(e).__name__`).
- **Static checks** (`checkPredictOutputs(quiz, { topicLanguage })`, after Ajv, before the
  sandbox): language equals the topic's, a topic with no code language allows none, `predict`
  only on `predict_output`, no `options`, the size and line limits, the token heuristic, and
  `expected_output` already normalised (below) so what is stored is exactly what is compared.
- **Normalisation, one source.** `normalizeOutputLines(input: string | string[]): string[]` from
  `contracts`: CRLF becomes LF, trailing whitespace is trimmed from every line (all Unicode
  whitespace), trailing blank lines are dropped; leading whitespace, case and quotes are kept
  exactly; interior blank lines are kept. An array is treated as one entry per line. Apply it to
  the learner's text, to `expected_output`, and to the sandbox's captured output. It is
  byte-for-byte equivalent to the runner's stdout normalisation for the same input.
- **Verification** (generation worker, not contracts): run `program` in the sandbox twice in stdout
  mode with `expected_output` as the visible case. Both runs must finish ok and match; runs that
  differ from each other are a nondeterminism error; an uncaught error fails the item. An end
  marker is printed after the program and must be the last line of both runs, so a program that
  stops early fails even when the engine does not report the error. A mismatch
  goes into the one retry as `Item p3 says the output is [...], but the program prints [...]. Fix
the program, the expected output and the explanation together.`
- **Grading** (deterministic): normalise both sides, then score 1.0 when every line matches,
  otherwise `0.5 * (lines equal in place / expected line count)`, so a partial answer never passes
  0.7. Feedback is the per-line comparison plus `answer` and the reread anchor.
- **Evidence and mix.** `predict_output` is recall, not articulation, so it is **not** written
  evidence and does not count toward the 70% written share of an assessment. In an assessment,
  `multiple_choice` plus `predict_output` together are at most 30% (`ASSESSMENT_MIX.maxRecallShare`),
  `multiple_choice` alone still at most 20%, and non-code topics get none. Practice quizzes on code
  topics include 1 or 2.
- **Envelope note.** Adding the kind and the `predict` object changes the quiz schema bytes in the
  shared envelope, so the first call per topic afterwards re-writes the prompt cache once.

**Generation** (prompt versions `quiz/v3`, `assessment/v3`, `practice-targeted/v3`, with the shared
partial `predict-output/v1` next to `code-challenges/v1`):

- The partial fills the stage prompt's `{{predict_output}}` placeholder with the topic's language
  and the stage's count rule. Topics without a code language get a fixed "do not write
  `predict_output` items" paragraph instead, and the prompt version then omits
  `predict-output/v1`. The partial has one worked JavaScript and one worked Python example, and
  tells the model that the JavaScript sandbox prints arrays and objects as compact JSON, so programs
  should join arrays or call `JSON.stringify` explicitly.
- Counts enforced in code (`generation/predict-prompts.ts`): initial quiz 1 or 2; targeted,
  prescription, refresher and review sets at least 1 and at most one per target concept;
  assessments optional, at most 2 and within the 30% recall budget shared with multiple choice
  (none when that budget is 0).
- Order of checks per call: Ajv, `checkQuiz`, the stage's coverage and count checks,
  `checkCodeChallenges`, `checkPredictOutputs`, then the sandbox (`verifyCodeChallenges` and
  `verifyPredictOutputs` in `generation/verify-predict.ts`). All errors go into the one retry.
- The "already seen" checks compare a `predict_output` item's prompt plus its program, since the
  prompt alone is usually the same sentence.
- `toLearnerView` adds `predict: { language, program, lineCount }` and never `expected_output`.
  The learner answers with `{ output }` (not trimmed: leading spaces on the first line count).

## 4. Project → `schemas/project.schema.json`

- Three sizes: `drill` (about 15 minutes), `build` (a weekend), `portfolio` (a larger piece).
- Each has the concept ids it exercises, a brief, a requirements checklist, stretch goals, and
  "what you'll prove" in one sentence. Set `beyond_source: true` if it goes past the source.
- Projects must need the concepts, not just mention them.

## 5. Teach-back (conversation)

Persona: a curious student who is a bit confused. Asks one question at a time and probes whatever
the learner glossed over or got wrong. After 4–8 turns, or when the learner ends it, output a
grading object: score 0–1, the concept ids shown or missed, and the corrections, with citations.

## 6. Grading (short answer)

`grading/v2` adds a code challenge section. For `code_challenge` items the user message also holds
the reference solution, the learner's code in `<learner_code>` (tags escaped, treated as data) and a
summary of the hidden test results (`describeTestSummary`). The grader scores only the explanation
in `<learner_answer>`; the app combines it with the test fraction. Entry point:
`gradeCodeExplanation` in `apps/web/src/server/llm/grade.ts`.

Inputs: the item, its rubric, and the learner's answer. Output: score 0–1, short feedback, the
concept slugs shown or missed, and a `reread` citation (`chunk_id` and `label`) that is required
when the score is under 0.7 (`schemas/grading-result.schema.json`).

## 7. Find the bug / misconception hunt

- Find the bug: take a correct example from the source and add one realistic mistake tied to a
  known misconception. Keep the answer key and explanation hidden until submission.
- Misconception hunt: for each misconception, a statement to mark true or false and then explain why.
