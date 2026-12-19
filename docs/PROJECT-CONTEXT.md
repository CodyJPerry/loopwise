# Learn-anything engine (working name)

Turns a learning source (a course, YouTube videos, articles, docs, PDFs or repos) into a structured
way to learn it deeply: a concept map, an ordered learning path, practice (quizzes, projects,
teach-back and more), and a mastery tracker with spaced review.

The name isn't final. Candidates are **Kiln**, **Groundwork**, **Distill**, **Deep Pass** and
**Loopwise**. Keep the name in one config value (`APP_NAME`) so renaming stays cheap.

## Read these first

| File                                        | What it holds                                                                         |
| ------------------------------------------- | ------------------------------------------------------------------------------------- |
| `docs/PRODUCT.md`                           | Vision, user, core loop, learning modes, what's out of scope                          |
| `docs/ARCHITECTURE.md`                      | Pipeline stages, components, draft data model, ingestion per source type              |
| `docs/ROADMAP.md`                           | Phase 1 (skill) and Phase 2 (app) milestones, with checklists                         |
| `docs/DECISIONS.md`                         | What's decided and what's still open. **Check before building anything big**          |
| `docs/PROMPTS.md`                           | Prompt design for each generation stage                                               |
| `schemas/*.json`                            | JSON Schemas for what the model generates (concept map, quiz, project, learning path) |
| `.claude/skills/learn-from-source/SKILL.md` | The Phase 1 skill: the whole loop working in a Claude session                         |

## The core loop

```
Sources → Ingest + normalize → Concept map → Learning path → Practice loop → Mastery tracker
                                                  ↑                                  │
                                                  └──── weak concepts come back ─────┘
```

Practice loop modes: quizzes (active recall), projects (in three sizes), teach-back, predict first,
find the bug, and misconception hunting.

## Non-negotiables

1. **Grounding.** Every generated question, answer, explanation and project requirement cites the
   source chunk it came from (video timestamp, page or section anchor, or file path and line). If the
   source doesn't support it, don't generate it, or mark it clearly as going beyond the source.
2. **Concepts are the unit.** Activities, attempts and mastery scores all link back to concept ids,
   never just to "the source".
3. **Structured output.** Generation returns JSON that validates against `schemas/`. Validate it,
   and retry once with the validation errors if it fails.
4. **Depth setting.** Every source has a `depth` of `skim`, `learn` or `master`, and it changes how
   much gets generated.
5. **Recall over recognition.** Prefer short-answer and explain-why questions to multiple choice.
   Multiple choice is fine for warm-ups, but its distractors must be real misconceptions.

## Developer context

The owner is a full-stack developer: Laravel/PHP, React/TypeScript, Next.js, Drupal. The proposed
Phase 2 stack is Laravel + React (Inertia) + Postgres + queues. It's **proposed, not decided**; see
`docs/DECISIONS.md`. Confirm the stack before scaffolding the app.

## How to work in this repo

- Start in **Phase 1**: use and refine the skill on real sources before writing app code. What
  Phase 1 teaches us (prompt quality, schema gaps) feeds Phase 2.
- When a decision gets made, record it in `docs/DECISIONS.md` (date, decision, why).
- When you change a schema, update the prompts that produce it and the skill that uses it.
- Keep prompts in versioned files, not inline strings, once the app exists (`resources/prompts/`).
- Ask before adding paid services (transcription, embeddings, hosting).
