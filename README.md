<p align="center"><img src="apps/web/src/app/icon.svg" width="96" alt="Loopwise logo"></p>

<h1 align="center">Loopwise</h1>

<p align="center"><strong>Turn anything you want to learn into a cited plan you actually remember.</strong></p>

<p align="center">
  <a href="https://github.com/CodyJPerry/loopwise/actions/workflows/ci.yml"><img src="https://github.com/CodyJPerry/loopwise/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue.svg" alt="MIT license"></a>
  <img src="https://img.shields.io/badge/node-%3E%3D24-339933?logo=node.js&logoColor=white" alt="Node 24 or later">
  <img src="https://img.shields.io/badge/pnpm-11-F69220?logo=pnpm&logoColor=white" alt="pnpm 11">
  <img src="https://img.shields.io/badge/Next.js-16-000000?logo=next.js&logoColor=white" alt="Next.js 16">
</p>

Loopwise turns a learning source (a link, a file, pasted text, a subject, or a page captured from your own browser) into a concept map, an ordered learning path, lessons, and graded practice with citations back to the source. Every graded answer updates a per-concept mastery score, and passed modules come back on a spaced review schedule.

It is a **local, single-user app**: no accounts, no hosted backend, nothing leaves your machine except the calls to Claude. Claude runs through your **logged-in Claude Code CLI**, so generation and grading use your Claude subscription, not an API key.

## See it in action

https://github.com/user-attachments/assets/32dc8f42-8121-4727-8e6f-8a7a31f5b791

| Graded feedback | Concept map | Mastery |
| --- | --- | --- |
| ![Quiz feedback](docs/media/quiz-feedback.png) | ![Concept map](docs/media/concept-map.png) | ![Mastery](docs/media/mastery.png) |

Shown with sample data.

## Contents

- [Why Loopwise](#why-loopwise)
- [Features](#features)
- [How it works](#how-it-works)
- [Getting started](#getting-started)
- [Daily use](#daily-use)
- [Documentation](#documentation)
- [Project layout](#project-layout)
- [Scripts](#scripts)
- [Contributing](#contributing)
- [License](#license)
- [Disclaimer](#disclaimer)

## Why Loopwise

You watch a course or read the docs, feel like you understood it, and a week later most of it is gone. Loopwise is built around the things that make learning stick:

- **Recall over re-reading.** Short-answer and explain-why questions, graded with feedback that cites the passage to re-read.
- **Mastery takes days, not one sitting.** A concept counts as mastered at a score of 0.8 or more, with a written answer, on 2 or more separate days. There is no shortcut by design.
- **Pass or Not Yet.** Each module ends in an assessment. Not Yet is not a fail: you get the weak concepts, a prescription practice set and a retake after 24 hours.
- **Spaced review.** Passed concepts come back on an FSRS schedule, reusing questions you have already seen.
- **Build something.** Every course of a program ends in a project you build in your own repo and get reviewed story by story.

## Features

**Capture and intake**

- One add box on the Learn page for a link (articles, YouTube), an upload (PDF, Markdown, text, HTML), pasted text or a subject
- Chrome MV3 extension that captures the page you are reading, including logged-in pages
- Source library with starter packs and research-proposed sources (always proposed, never auto-approved)

**Understand**

- Concept map with prerequisites, misconceptions and clickable citations
- Learning path of modules from foundations to advanced, sized by depth (skim, learn, master)
- Per-module lessons in a patient-expert teacher voice; reading them unlocks the module's quiz
- Study guide per module: what the assessment covers, key terms, passages to read

**Practise and prove it**

- Quizzes, targeted practice sets and module assessments, graded by Claude against a rubric
- Code challenges for JavaScript, TypeScript and Python topics, run in a local WASM sandbox (QuickJS, Pyodide)
- Per-concept mastery, a mastery heatmap and a Progress page

**Remember**

- Spaced review (FSRS) after a Pass; "needs work" flag and a refresher after repeated misses
- Today agenda: the next few steps across everything you are learning

**Go further**

- Programs of courses with a course gate; auto-drafted programs from a subject and depth, with optional web research, redraft and a plan check after each course
- Companion programs that follow a video course outline (master.dev first) with Watch links and Watched marks
- Frontend Mentor style project challenges: brief, user stories, spec, sample data, wireframe and acceptance tests; submit a GitHub repo and get a story-by-story review that also feeds mastery
- Light, dark and system themes

## How it works

```mermaid
flowchart LR
    S[Source<br/>link, upload, paste,<br/>capture, subject] --> I[Ingest<br/>extract and chunk]
    I --> M[Concept map]
    M --> P[Learning path]
    P --> L[Lessons]
    L --> Q[Practice and quizzes]
    Q --> A{Module<br/>assessment}
    A -- Not Yet --> Q
    A -- Pass --> R[Spaced review]
    R -- needs work --> Q
    A -- every module --> J[Course project]
    J -- Met --> N[Next course]
```

1. **Ingest.** A job extracts clean text from each source and splits it into chunks with citation anchors (timestamps, pages, headings).
2. **Generate.** Claude builds the concept map, then the learning path. JSON output is validated against `schemas/` (Ajv plus semantic checks), with one retry on failure.
3. **Study.** Lessons, the study guide and quizzes are generated lazily, only for modules you have unlocked.
4. **Grade.** Every attempt updates `concept_mastery`. The module assessment decides Pass or Not Yet; Pass opens the next module and enrolls its concepts in review.
5. **Build.** In a program, a course completes when its modules are mastered and its project review is Met.

Claude calls go through `ClaudeCliClient` (`claude -p --output-format json --json-schema`) behind the `LlmClient` interface in `apps/web/src/server/llm/`. Because it uses your personal subscription, **if Loopwise is ever shared with other people, switch to an API provider first**; `LlmClient` is built for that swap. Architecture details are in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Getting started

### Requirements

- Node 24 and pnpm 11
- Docker (Postgres 17 runs in a container on `127.0.0.1:5433`)
- The Claude Code CLI, installed and logged in to a Claude subscription (run `claude` once and sign in)
- Optional: `pdftotext` (poppler) for PDF uploads, `yt-dlp` for YouTube captions, and the GitHub CLI `gh` (logged in) for project reviews. On macOS: `brew install poppler yt-dlp gh`

### Quick start

```bash
pnpm install
pnpm setup                  # creates .env and generates LOOPWISE_CAPTURE_TOKEN
docker compose up -d        # Postgres on 127.0.0.1:5433
pnpm db:migrate
pnpm run doctor --probe     # checks everything, plus one tiny real Claude call
pnpm dev                    # web + worker at http://127.0.0.1:3737
```

With [just](https://github.com/casey/just) installed, `just dev` runs the Docker, migrate and dev steps in one go.

Every setting has a default; see [docs/CONFIGURATION.md](docs/CONFIGURATION.md) to tune models, mastery rules or review limits.

### Capture extension (optional)

Build and load the Chrome extension by following [apps/extension/README.md](apps/extension/README.md), then paste `LOOPWISE_CAPTURE_TOKEN` from `.env` into its options page.

## Daily use

1. Open http://127.0.0.1:3737. **Today** shows what to do next; **Learn** holds everything you are learning and your sources.
2. Paste a link, drop a file or type a subject into the add box on Learn, and pick a depth.
3. When the sources are ready, press **Generate** for the concept map and learning path.
4. Read the first module's lessons, practise, and take the assessment once every concept is ready.
5. Come back on later days: review what is due, keep practising, and watch mastery grow.

Every Claude call that drafts a program, checks a plan, writes a project brief or reviews a project starts only when you press its button. The [user guide](docs/USER-GUIDE.md) covers review, programs, drafts, companions, projects and the full troubleshooting list.

## Documentation

| Doc                                            | What it covers                              |
| ---------------------------------------------- | ------------------------------------------- |
| [docs/README.md](docs/README.md)               | Index of every doc                          |
| [docs/USER-GUIDE.md](docs/USER-GUIDE.md)       | Day-to-day use, every flow, troubleshooting |
| [docs/CONFIGURATION.md](docs/CONFIGURATION.md) | Every environment variable, with defaults   |
| [docs/PRODUCT.md](docs/PRODUCT.md)             | Vision, core loop, learning modes, scope    |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)   | Pipeline, data model, services, gates       |
| [docs/PROMPTS.md](docs/PROMPTS.md)             | Prompt design for each generation stage     |
| [docs/DECISIONS.md](docs/DECISIONS.md)         | Decisions log, with dates and reasons       |
| [docs/ROADMAP.md](docs/ROADMAP.md)             | Milestones, done and next                   |

## Project layout

| Path                                                       | What lives there                                                               |
| ---------------------------------------------------------- | ------------------------------------------------------------------------------ |
| [`apps/web`](apps/web/README.md)                           | Next.js app: pages, route handlers, server actions, services, database, worker |
| [`apps/extension`](apps/extension/README.md)               | Chrome MV3 capture extension                                                   |
| [`packages/contracts`](packages/contracts/README.md)       | Ajv validators, generated types and semantic checks over `schemas/`            |
| [`packages/runner`](packages/runner/README.md)             | Sandbox that runs learner code (QuickJS, Pyodide)                              |
| [`packages/course-sites`](packages/course-sites/README.md) | Course site adapters that parse a public course outline                        |
| `schemas/`                                                 | JSON Schemas: the contract for generated JSON and the capture payload          |
| `prompts/`                                                 | Versioned prompt files, one folder per stage                                   |
| `scripts/`                                                 | `setup`, `doctor`, `smoke`                                                     |
| `docs/`                                                    | Product, architecture, prompts, decisions, roadmap, guides                     |

## Scripts

| Command                                | What it does                                                             |
| -------------------------------------- | ------------------------------------------------------------------------ |
| `pnpm dev`                             | Next.js and the worker together, bound to 127.0.0.1                      |
| `pnpm build`                           | Production build of the web app                                          |
| `pnpm typecheck`                       | TypeScript across the workspace                                          |
| `pnpm lint`                            | ESLint                                                                   |
| `pnpm test`                            | Vitest across the workspace (web tests use the `loopwise_test` database) |
| `pnpm db:generate` / `pnpm db:migrate` | Create / apply Drizzle migrations                                        |
| `pnpm db:studio`                       | Drizzle Studio                                                           |
| `pnpm setup`                           | Create `.env` and the capture token                                      |
| `pnpm run doctor [--probe]`            | Check Docker, Postgres, pdftotext, yt-dlp and the Claude CLI             |
| `pnpm smoke [--keep]`                  | Real end-to-end run with the Claude CLI (about 30 calls)                 |
| `pnpm --filter extension build`        | Build the extension into `apps/extension/dist`                           |
| `pnpm format`                          | Prettier over code directories only                                      |

Use `pnpm run doctor`, not `pnpm doctor` (that is a pnpm built-in). More fixes are in the [troubleshooting section](docs/USER-GUIDE.md#troubleshooting) of the user guide.

## Contributing

Loopwise is a personal project, but issues and pull requests are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md) for setup, checks and house style, and [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md).

## License

[MIT](LICENSE)

## Disclaimer

Loopwise is an independent project and is not affiliated with or endorsed by Anthropic, Frontend Mentor or master.dev. It calls Claude through your own logged-in Claude Code CLI, using your subscription.
