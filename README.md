# Loopwise

Loopwise turns something you want to learn (a link, a file, pasted text, or a page captured from your own logged-in browser) into a concept map, an ordered learning path, and graded quizzes with citations back to the source. Every graded answer updates a per-concept mastery score. It is a local, single-user app: no accounts, nothing leaves your machine except the calls to Claude.

Claude is called through the locally installed, logged-in Claude Code CLI, so generation and grading use your Claude subscription usage limits, not an API key. If this app is ever shared with other people, switch to an API provider first (the `LlmClient` interface in `apps/web/src/server/llm/` is built for that).

## Prerequisites

- Docker (Postgres 17 runs in a container)
- Node 24 and pnpm 11
- `pdftotext` (poppler) for PDF uploads: `brew install poppler`
- `yt-dlp` for YouTube captions: `brew install yt-dlp`
- The Claude Code CLI, installed and logged in to a Claude subscription (run `claude` once and sign in)

## Setup

```bash
pnpm install
pnpm setup                  # creates .env and generates LOOPWISE_CAPTURE_TOKEN
docker compose up -d        # Postgres on 127.0.0.1:5433
pnpm db:migrate
pnpm run doctor --probe     # checks everything, plus one tiny real Claude call
pnpm dev                    # web + worker at http://127.0.0.1:3737
```

`just dev` does the Docker, migrate and dev steps in one go.

## Capture extension

The Chrome extension sends the page you are reading (including logged-in pages) to the app. Build and load it by following [apps/extension/README.md](apps/extension/README.md), then paste `LOOPWISE_CAPTURE_TOKEN` from `.env` into its options page.

## Daily use

1. Open http://127.0.0.1:3737 and create a topic (title, depth: skim, learn or master, optional goal).
2. Add sources: paste a link (articles, YouTube), upload a PDF/Markdown/text/HTML file, paste text, or capture a page with the extension.
3. Wait for each source to reach `ready`. A YouTube video without captions lands in `needs_transcript`; paste the transcript to continue.
4. Click Generate. You get a concept map (with clickable citations) and a learning path of modules.
5. Only the first module is open. Open it to read its study guide (what the assessment covers, key terms, passages to read), then generate its practice quiz, answer one question at a time and read the graded feedback. Below 0.7 you get a link to re-read the cited passage.
6. A concept counts as mastered at a score of 0.8 or more, with at least one written answer, across answers given on 2 or more separate days. Practise over a couple of days; there is no shortcut by design. Ask for a targeted practice set on any weak concept.
7. When every concept in the module is ready, start the module assessment: new questions, no feedback until you submit. You get Pass (the next module opens) or Not Yet. Not Yet is not a fail: you get the weak concepts, passages to re-read, a prescription practice set and a retake after 24 hours.
8. Watch the mastery list update, weakest concepts first.
9. On a topic about code (JavaScript, TypeScript or Python, detected from your sources and editable in Edit topic), quizzes and assessments include code challenges: write or fix a function, press Run to try the visible examples, Check (practice only) to see which hidden tests pass, and Submit with a short explanation of why it works. Your code runs in a sandbox on this computer. A submission scores from the hidden tests and the explanation together; failing code stays below the pass line.

### Spaced review

When you Pass a module assessment, its concepts join a spaced review schedule (FSRS, whole-day intervals). Open **Review** to see what is due today and how long it should take, then start a session. Review reuses questions you have already been given, so it costs no Claude generation call; multiple choice and predict-the-output answers are graded instantly, with no model call at all.

- Only review answers move the schedule. Practice still changes your mastery score, but it does not reschedule a concept that is already in review.
- Two review misses in a row mark a concept **needs work**. Your module stays mastered and the next one stays open; the module page shows a refresher (passages to re-read, and an optional practice set). Any practice answer scoring 0.8 or more clears the flag.
- A concept with no unused question left shows as starved; you can ask for new review questions (one generation call, only when you press the button).
- The topic page has a mastery heatmap: not started, learning, in review, needs work.
- Tune it in `.env`: `REVIEW_SESSION_SIZE`, `REVIEW_DAILY_LIMIT`, `REVIEW_REUSE_MIN_DAYS`, `REVIEW_LAPSE_MISSES`, `FSRS_REQUEST_RETENTION`, `FSRS_MAXIMUM_INTERVAL_DAYS`.

Regenerating the concept map is refused once any quiz attempt exists, so your history stays attached to the concepts it was recorded against.

## Project layout

| Path                 | What lives there                                                         |
| -------------------- | ------------------------------------------------------------------------ |
| `apps/web`           | Next.js app: pages, route handlers, server actions, services, DB, worker |
| `apps/web/worker`    | pg-boss worker process (ingestion and generation jobs)                   |
| `apps/extension`     | Chrome MV3 capture extension                                             |
| `packages/contracts` | Ajv validators, generated types and semantic checks over `schemas/`      |
| `packages/runner`    | Sandbox that runs learner code (QuickJS, Pyodide); see its README        |
| `schemas/`           | JSON Schemas: the contract for generated JSON and the capture payload    |
| `prompts/`           | Versioned prompt files, `prompts/<stage>/v1.md`                          |
| `scripts/`           | `setup`, `doctor`, `smoke`                                               |
| `docs/`              | Product, architecture, roadmap, prompts, decisions                       |

## Scripts

| Command                           | What it does                                                 |
| --------------------------------- | ------------------------------------------------------------ |
| `pnpm dev`                        | Next.js and the worker together, bound to 127.0.0.1          |
| `pnpm build`                      | Production build of the web app                              |
| `pnpm typecheck`                  | TypeScript across the workspace                              |
| `pnpm lint`                       | ESLint                                                       |
| `pnpm test`                       | Vitest across the workspace                                  |
| `pnpm db:generate` / `db:migrate` | Create / apply Drizzle migrations                            |
| `pnpm db:studio`                  | Drizzle Studio                                               |
| `pnpm setup`                      | Create `.env` and the capture token                          |
| `pnpm run doctor [--probe]`       | Check Docker, Postgres, pdftotext, yt-dlp and the Claude CLI |
| `pnpm smoke [--keep]`             | End-to-end run: gates, code, review (about 30 calls)         |
| `pnpm --filter extension build`   | Build the extension into `apps/extension/dist`               |
| `pnpm format`                     | Prettier over code directories only                          |

`pnpm smoke` exits 0 on success, 1 on failure and 2 when the Claude CLI is not logged in.

## Troubleshooting

- **`pnpm doctor` prints pnpm health checks, not ours.** `doctor` is a built-in pnpm command. Use `pnpm run doctor` (or `just doctor`).
- **Generation sits at "mapping" or a quiz stays "generating".** Likely a Claude usage limit or a busy API. The job retries automatically with backoff (2 minutes, doubling, up to 1 hour). The worker log shows the reason. If the worker restarted mid-job, restart it again: on startup it re-queues anything left stuck. Run one worker only.
- **A module is locked.** The reason is shown on it (for example "Pass the X assessment first"). Mastery needs written answers on 2 or more days; change the rules with `MASTERY_*` and `ASSESSMENT_*` in `.env`.
- **A source is `needs_transcript`.** The video has no captions, or `yt-dlp` is missing. Paste the transcript into the box on the source.
- **A source is `failed`.** The message under it says why (page blocked, PDF with no text layer, file too large). Fix it and use Retry.
- **Code challenges say the runner could not start.** The runner finds `packages/runner` from the working directory; set `LOOPWISE_RUNNER_DIR` if you start the app from somewhere else. Python takes about 1.3 s to start after each run, so a second Run within that time waits.
- **Port 3737 is in use.** Set `LOOPWISE_PORT` in `.env`, and update the app URL in the extension options.
- **Port 5433 is in use.** Another Postgres is on it. Change the port mapping in `docker-compose.yml` and `DATABASE_URL`.
- **"Claude CLI is not logged in".** Run `claude` in a terminal, sign in, then retry.
- **Extension says 401.** The token in its options page does not match `LOOPWISE_CAPTURE_TOKEN` in `.env`.
