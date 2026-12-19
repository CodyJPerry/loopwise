---
name: learn-from-source
description: Turn a learning source (YouTube video, article, docs page, PDF, repo, or pasted course lesson) into a concept map, learning path, and practice — quizzes, projects, teach-back. Use when the user shares something they want to learn deeply, not just summarize.
---

# Learn from source

Turn a source into a way to learn it properly. Work through the stages in order and save each
stage's output as JSON under `sessions/<topic-slug>/`, so later stages and later sessions can
pick it up.

## 0. Set up

Ask once, in a single message, unless the user already said:

- **Depth**: skim, learn (the default) or master
- **Goal**: what they want to be able to do afterwards (optional)

Create `sessions/<topic-slug>/` and write `topic.json`: `{title, depth, goal, sources: []}`.

## 1. Ingest

Get the source into `sessions/<topic-slug>/chunks.json` as `[{id, source, anchor, text}]`.

| Source               | How                                                                                                                                                                                                                    |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| YouTube              | `yt-dlp --write-auto-subs --sub-format vtt --skip-download <url>`, then parse the VTT into chunks by time (about 2–3 minutes each); anchor `t=MM:SS`. If captions aren't available, ask the user to paste a transcript |
| Article / docs page  | Fetch the page and keep the main text; anchor = nearest heading or paragraph number                                                                                                                                    |
| PDF                  | `pdftotext -layout`; anchor = page number                                                                                                                                                                              |
| Repo                 | Shallow clone; README, `docs/`, then the key source files; anchor = `path:line`                                                                                                                                        |
| Pasted course lesson | Split by headings or paragraphs; anchor = lesson + section                                                                                                                                                             |

Chunks should be about 500–1,500 tokens and split at natural breaks.

## 2. Concept map

Follow `docs/PROMPTS.md` §1. Write `concept-map.json`, which must validate against
`schemas/concept-map.schema.json`. Show the user a compact view: concepts in prerequisite order,
one line each, plus how many misconceptions you found. Ask whether anything is missing or wrongly
scoped before going on.

## 3. Learning path

Follow `docs/PROMPTS.md` §2 and write `learning-path.json`. Show the modules and their goals.

## 4. Practice, one module at a time

For the current module, offer the modes that fit the depth:

- **Quiz** (§3): ask one question at a time and wait for an answer. Grade with the rubric (§6),
  give short feedback, and cite the anchor to re-read when the answer was weak.
- **Project** (§4): give the brief and checklist for the size that fits; review what the user
  pastes back.
- **Teach-back** (§5): play the confused student, then grade.
- **Predict first / find the bug / misconception hunt** (§7).

Never show answers before the user has tried. Grounding matters: every question and correction
cites its anchor.

## 5. Track mastery

After each graded item, update `mastery.json`: `{concept_id: {score, attempts, last_seen}}`, with
`score` as a running average weighted toward recent attempts. At the end of a session:

- Show the concepts from weakest to strongest.
- Suggest when to come back (weak: tomorrow, medium: 3 days, strong: a week).
- Write the next session's starting point to `topic.json`.

## Resuming

If `sessions/<topic-slug>/` already exists, read `topic.json` and `mastery.json` and start with a
short review of the weakest 3–5 concepts before moving on.

## Rules

- Use only what the source supports; flag anything beyond it as such.
- Prefer recall to recognition.
- Keep each turn short: one question, one piece of feedback.
- Validate the JSON against the schemas. When a schema doesn't fit the output, say so and propose a
  change rather than bending the output to fit.
