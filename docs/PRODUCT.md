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
| Course      | Multi-lesson online course       | A supported course URL becomes a course companion from its public outline (below); otherwise lessons are captured with the extension, pasted or uploaded |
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
| skim   | Core ideas only (about 5 to 10) | 1 to 2 quiz items         | None, or one drill                  |
| learn  | Full map (about 10 to 25)       | 3 to 5 across modes       | Drill + weekend build               |
| master | Full map plus edge cases     | 5+, every mode         | All three sizes, plus spaced review |

## Course companion

A video course is many paid lessons in sections, watched over weeks. Pasting a supported course
URL (master.dev first) into Learn builds a **companion program** from the course's public
outline, with no login and no Claude call:

- one program per course, and one course per section, each listing its lessons with their
  titles, lengths, short descriptions and a link to watch them on the course site;
- a **Watched** mark per lesson (and "Mark section watched"); Loopwise never reads the site's own
  progress;
- **follow along**: a section can be studied once every lesson in it is watched and the previous
  section has been started;
- starting a section makes it an ordinary topic whose source is that section's outline. Generate
  then builds the concept map, path and lessons from the lesson titles and descriptions plus
  Claude's general knowledge, marked as beyond the source;
- Today suggests the next lesson to watch, and then the section to study once it is ready.

Only the public outline is stored, locally; the videos stay on the course site. Importing lesson
transcripts (one click, through the extension) is a later milestone.

## Out of scope (for now)

- Multi-user, sharing, social features
- Generating video or audio
- Hosting or redistributing copyrighted course content: sources stay private to the user
- Mobile app (responsive web is enough)

## What success looks like

- After a week the learner can explain the main concepts without notes, as judged by teach-back.
- Review sessions take under 10 minutes and target the concepts the learner is actually weak on.
- Adding a new source and getting a usable learning path takes under 5 minutes.
