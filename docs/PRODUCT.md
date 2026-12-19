# Product

## Vision

You find a great course, video series or set of docs, watch or read it, feel like you understood it,
and a week later most of it is gone. This tool turns any source you want to learn into a plan that
makes you actually use the material: recall it, build with it, explain it, and come back to it at the
right times until it sticks.

## Primary user

One person learning on their own (the owner, at first). They feed it sources they've chosen and want
depth, not just a summary. Multi-user, teams and teaching others are out of scope for now.

## Inputs

| Source type | Examples                         | Notes                                                                       |
| ----------- | -------------------------------- | --------------------------------------------------------------------------- |
| Course      | Multi-lesson online course       | Usually behind a login: lessons are exported, pasted or uploaded one by one |
| YouTube     | One video or a playlist          | Needs a transcript; keep timestamps                                         |
| Article     | Blog post, essay, news explainer | Pull the main text, drop the page clutter                                   |
| Docs site   | Framework or API docs            | Crawl from a start URL within limits; keep section anchors                  |
| PDF / book  | Papers, ebooks, manuals          | Keep page numbers                                                           |
| Repo        | GitHub repository                | README, docs folder, key source files                                       |

Several sources can feed one **learning topic** (for example, three videos and a docs site on the
same subject). Where sources overlap or disagree, that becomes material for synthesis questions.

## The core loop

1. **Ingest.** Turn each source into clean text chunks with citation anchors.
2. **Concept map.** Pull out the key concepts, their prerequisites, how they relate, and the common
   misconceptions about each.
3. **Learning path.** Order the concepts into modules from foundations to advanced, sized by depth.
4. **Practice loop.** For each module, activities in several modes (below).
5. **Mastery tracker.** Each attempt updates a mastery score per concept and schedules a review.
   Weak concepts come back into the path.

## Learning modes

| Mode               | What happens                                                                                 | Why it works                                    |
| ------------------ | -------------------------------------------------------------------------------------------- | ----------------------------------------------- |
| Quiz               | Short-answer, explain-why, and some multiple choice; each one cites its source               | Recalling from memory beats re-reading          |
| Project            | Three sizes: a 15-minute drill, a weekend build, a portfolio piece; each tied to concept ids | Applying it exposes the gaps                    |
| Teach-back         | The learner explains a concept; the model plays a confused student and probes the gaps       | Explaining shows what you only _think_ you know |
| Predict first      | Before a section, guess what it will say, then compare                                       | Being wrong first makes the right answer stick  |
| Find the bug       | A broken snippet, flawed argument or wrong worked example built from the source              | Recognizing errors needs real understanding     |
| Misconception hunt | Targets the 3 to 5 things people usually get wrong about a concept                           | Goes straight at what fails in practice         |
| Synthesis          | Questions across several sources: where they agree, disagree or leave gaps                   | Builds a picture bigger than any single source  |

## Depth settings

| Depth  | Concepts                     | Activities per concept | Projects                            |
| ------ | ---------------------------- | ---------------------- | ----------------------------------- |
| skim   | Core ideas only (about 5–10) | 1–2 quiz items         | None, or one drill                  |
| learn  | Full map (about 10–25)       | 3–5 across modes       | Drill + weekend build               |
| master | Full map plus edge cases     | 5+, every mode         | All three sizes, plus spaced review |

## Out of scope (for now)

- Multi-user, sharing, social features
- Generating video or audio
- Hosting or redistributing copyrighted course content: sources stay private to the user
- Mobile app (responsive web is enough)

## What success looks like

- After a week the learner can explain the main concepts without notes, as judged by teach-back.
- Review sessions take under 10 minutes and target the concepts the learner is actually weak on.
- Adding a new source and getting a usable learning path takes under 5 minutes.
