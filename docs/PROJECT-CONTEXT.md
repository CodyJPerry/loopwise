# Project context

Loopwise turns a learning source (a course outline, YouTube videos, articles, docs, PDFs or pasted text) into a structured way to learn it deeply: a concept map, an ordered learning path, lessons, practice, assessments, projects, and a mastery tracker with spaced review. It is a local, single-user Next.js app that calls Claude through the logged-in Claude Code CLI. The name lives in one config value (`APP_NAME`).

For setup see the [root README](../README.md); for every other doc see the [docs index](README.md).

## The core loop

```
Sources -> Ingest + chunk -> Concept map -> Learning path -> Lessons -> Practice -> Assessment -> Review
                                                 ^                                                  |
                                                 +------------- weak concepts come back -----------+
```

Programs group topics into courses, and each course of a program ends in a project challenge.

## Non-negotiables

1. **Grounding.** Every generated question, answer, explanation and project requirement cites the source chunk it came from (video timestamp, page or section anchor, or file path and line). If the source doesn't support it, don't generate it, or mark it clearly as going beyond the source.
2. **Concepts are the unit.** Activities, attempts and mastery scores all link back to concept ids, never just to "the source".
3. **Structured output.** Generation returns JSON that validates against `schemas/`. Validate it, and retry once with the validation errors if it fails.
4. **Depth setting.** Every topic has a `depth` of `skim`, `learn` or `master`, and it changes how much gets generated.
5. **Recall over recognition.** Prefer short-answer and explain-why questions to multiple choice. Multiple choice is fine for warm-ups, but its distractors must be real misconceptions.

## How to work in this repo

- Check [DECISIONS.md](DECISIONS.md) before building anything big, and record new decisions there (date, decision, why).
- When you change a schema, update the prompts that produce it (`prompts/`) and [PROMPTS.md](PROMPTS.md).
- Keep prompts in versioned files under `prompts/`, never inline strings.
- Ask before adding paid services (transcription, embeddings, hosting).
- Contribution rules (tests, the test database, owner-pressed Claude calls, house style) are in [CONTRIBUTING.md](../CONTRIBUTING.md).

The Phase 1 prototype (a Claude skill that ran the loop in a chat session) is archived in [archive/phase-1-skill/](archive/phase-1-skill/SKILL.md).
