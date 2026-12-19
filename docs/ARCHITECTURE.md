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
| Course    | Paste, upload, or exported files per lesson; no scraping behind logins                                               | Lesson + timestamp or section      |

**Chunking.** Split on natural boundaries (headings, transcript pauses, lessons) into chunks of
about 500–1,500 tokens, each with an `anchor`, `position` and `source_id`.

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
- Short answer, explain-why, teach-back: the model grades against a rubric made at generation time
  and returns a score, feedback, and which concept ids the answer showed or missed.
- Projects: a self-check against a requirements checklist, with optional model review of pasted
  code or a write-up.

## Mastery and spaced review

- Each graded attempt updates `concept_mastery` for every concept the activity covers.
- Scheduling: start with SM-2 because it's simple, with FSRS as an upgrade path. The fields above
  support both.
- A daily review queue pulls concepts that are due, weakest first, and picks an activity mode the
  learner hasn't used recently for that concept.
- A concept under a threshold (for example 0.5) after several attempts sends its module back into
  the active path.

## Claude API usage

- Use structured outputs or tool use to get JSON, and validate against `schemas/`.
- Keep the model name in config, not in code. Check docs.claude.com for current models.
- Cache the source chunks across stages (prompt caching).
- Log every generation: prompt version, model, tokens, latency, validation result.

## Proposed stack (not decided)

Laravel 12 + Inertia + React/TypeScript, Postgres (pgvector optional for search across chunks),
Redis queues with Horizon, and the Anthropic PHP SDK or plain HTTP. See `DECISIONS.md`.
