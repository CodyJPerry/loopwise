# User guide

How to use Loopwise day to day, flow by flow. Setup is in the [root README](../README.md); settings are in [CONFIGURATION.md](CONFIGURATION.md).

The app runs at http://127.0.0.1:3737 (or your `LOOPWISE_PORT`). The header has three places: **Today** (your agenda, plus Review), **Learn** (everything you are learning, and your sources) and **Progress** (study time this week and mastery per topic).

## Contents

- [Start a topic](#start-a-topic)
- [Study a module](#study-a-module)
- [Code challenges](#code-challenges)
- [Spaced review](#spaced-review)
- [Today](#today)
- [Source library](#source-library)
- [Programs and courses](#programs-and-courses)
- [Auto-drafted programs](#auto-drafted-programs)
- [Companion programs](#companion-programs)
- [Project challenges](#project-challenges)
- [Troubleshooting](#troubleshooting)

## Start a topic

1. Open **Learn** and use the add box (press `N` to focus it). Paste a link (articles, YouTube), paste text, press **Add a file** for a PDF, Markdown, text or HTML file, or type a subject. The preview shows what it detected, a provisional title, the shapes you can build (topic or program) and a depth: skim, learn or master.
2. You can also capture a page with the [Chrome extension](../apps/extension/README.md), or add more sources on the topic page (a link, an upload, pasted text, or an entry from your library).
3. Wait for each source to reach `ready`. The provisional title is replaced by the source's own title after ingestion. A YouTube video without captions lands in `needs_transcript`; paste the transcript to continue.
4. Press **Generate**. You get a concept map (with clickable citations) and a learning path of modules.

Regenerating the concept map is refused once any quiz attempt exists, so your history stays attached to the concepts it was recorded against.

## Study a module

1. Only the first module is open. Opening it writes its **lessons** (2 to 6, in a patient-expert teacher voice) and its **study guide** (what the assessment covers, key terms, passages to read). Lessons cite the source where it covers the point and mark anything else as "Beyond the source".
2. Read the lessons, pressing **Mark as read and continue** at the end of each. The module's quiz, practice sets, code runs and assessment open once every lesson is read. A mastered module never locks again.
3. Generate the practice quiz, answer one question at a time and read the graded feedback. Below 0.7 you get a link to re-read the cited passage.
4. A concept counts as mastered at a score of 0.8 or more, with at least one written answer, across answers given on 2 or more separate days. Ask for a targeted practice set on any weak concept.
5. When every concept in the module is ready, start the **module assessment**: new questions, no feedback until you submit. You get **Pass** (the next module opens) or **Not Yet**. Not Yet gives you the weak concepts, passages to re-read, a prescription practice set and a retake after 24 hours.
6. Watch the mastery list update, weakest concepts first.

## Code challenges

On a topic about code (JavaScript, TypeScript or Python, detected from your sources and editable in Edit topic), quizzes and assessments include code challenges: write or fix a function, press **Run** to try the visible examples, **Check** (practice only) to see which hidden tests pass, and **Submit** with a short explanation of why it works. Your code runs in a sandbox on this computer ([packages/runner](../packages/runner/README.md)). A submission scores from the hidden tests and the explanation together; failing code stays below the pass line.

## Spaced review

When you Pass a module assessment, its concepts join a spaced review schedule (FSRS, whole-day intervals). Open **Review** from Today to see what is due and how long it should take, then start a session. Review reuses questions you have already been given, so it costs no generation call; multiple choice, multi-select and predict-the-output answers are graded instantly, with no model call at all.

- Only review answers move the schedule. Practice still changes your mastery score, but it does not reschedule a concept that is already in review.
- Two review misses in a row mark a concept **needs work**. The module stays mastered and the next one stays open; the module page shows a refresher (passages to re-read, and an optional practice set). Any practice answer scoring 0.8 or more clears the flag.
- A concept with no unused question left shows as starved; you can ask for new review questions (one generation call, only when you press the button).
- The topic page and Progress have a mastery heatmap: not started, learning, in review, needs work.

## Today

Today is an agenda, not a dashboard. It lists at most three next steps across everything you are learning: review that is due comes first, then things like continuing a module, a refresher, the project that is keeping a course locked, starting the next course, and a ready draft or plan check. Lessons to watch for companion programs come after those, outside the cap. When there is nothing to do, it says so and points you to Learn. "In motion" lists what is being built. Study time is an estimate from answer timestamps.

## Source library

Learn's **Sources** tab is your library of reusable links, filterable by subject, search text and status.

- Entries are **proposed**, **approved**, **rejected** or **archived**. Only approved entries reach topics, pickers and Start a topic. Adding a link by hand approves it.
- **Starter packs** (checked-in lists per subject) import as proposed, so you review them before use.
- Sources suggested by program research also land as proposed, after a link check. They are never auto-approved.
- Links are stored in canonical form, so the same page added twice is one entry. A topic's Sources card has "Add from library" and "Save to library".

## Programs and courses

A program is an ordered list of courses toward one goal. Each course becomes an ordinary topic when you start it.

- Course 1 is open; each later course opens when the one before it is completed.
- A course is completed when every module of its topic is mastered **and** its project is Met (see [Project challenges](#project-challenges)). Completion is sticky.
- You can edit planned courses that have not started yet. Programs are listed in Learn under Programs.

## Auto-drafted programs

1. Type a subject in Learn and pick the Program shape, or open New program. Choose a depth (Overview, Working, Deep) and optionally answer what you already know, why you are learning it and your hours per week.
2. "Research current curricula first" is on by default: Claude searches the web for official docs, syllabi and well-known curricula and suggests sources (as proposed library entries).
3. Press **Draft my program**. The draft has an outcome goal with "done when" checks, why the courses are in this order, and ordered courses with goals, objectives, hours and prerequisites, ending in a capstone.
4. Edit anything: reorder, remove or add courses, approve or reject suggested sources, or **Redraft this course** with an optional instruction. Budget and capstone warnings never block. **Create program** makes it.
5. After each completed course, **Check the plan against how this went** reads that course's mastery and suggests at most 3 changes to courses not yet started. **Accept all** or **Dismiss**.

Edit by hand keeps the plain program form if you prefer to type courses yourself.

## Companion programs

Paste a supported course URL (master.dev first) into Learn to build a companion program from the course's public outline, with no login and no Claude call.

- One course per section, each listing its lessons with titles, lengths, descriptions and a **Watch** link to the course site.
- Mark lessons **Watched** (or "Mark section watched"). Loopwise never reads the site's own progress.
- A section can be studied once every lesson in it is watched and the previous section has been started. Starting it builds a topic from that section's outline.
- One optional **Final project** follows the last section and unlocks once that section has started. It never gates anything.

## Project challenges

Every course of an ordinary program ends in something you build.

1. **Brief.** On an unlocked course, press **Get the project brief**. You get a title, pitch, difficulty (Newbie to Guru), hours, the brief, required and Bonus user stories (each showing the concepts it exercises), a spec with sample data, a starter README, a wireframe for UI projects and acceptance tests to run on your own machine. Each file has Copy and Download.
2. **Build** it in your own GitHub repo. Private repos are fine.
3. **Submit for review** with the repo address, an optional branch, an optional live URL and a note. Loopwise copies the repo with your own `gh` login, drops secrets files and noise, redacts secret-looking values and sends the source to Claude. Nothing from your repo is ever run, and the live URL is linked, never visited.
4. **Review.** Each story comes back Met, Partly, Not yet or Cannot tell, with links to files and lines at the reviewed commit, plus strengths, improvements and next steps. The verdict is decided in code: **Met** only when every required story is met. Otherwise it is **Not Yet**, and you can improve and resubmit.
5. **Mastery evidence.** A ready review also counts toward the mastery of the concepts its required stories exercise (Met 1, Partly 0.5, Not yet 0), once per review. It never unlocks a module or moves a review schedule.

## Troubleshooting

- **`pnpm doctor` prints pnpm health checks, not ours.** `doctor` is a built-in pnpm command. Use `pnpm run doctor` (or `just doctor`).
- **Generation sits at "mapping" or a quiz stays "generating".** Likely a Claude usage limit or a busy service. The job retries automatically with backoff (2 minutes, doubling, up to 1 hour); the worker log shows the reason. If the worker restarted mid-job, restart it again: on startup it re-queues generation left stuck. Run one worker only.
- **A draft, plan check or project shows "Interrupted; try again".** The worker restarted while it ran. These are never re-queued automatically; press Try again.
- **A module is locked.** The reason is shown on it (for example "Pass the X assessment first", or unread lessons). Mastery needs written answers on 2 or more days; change the rules with `MASTERY_*` and `ASSESSMENT_*` in `.env`.
- **A course stays locked.** The previous course needs every module mastered and its project Met.
- **A source is `needs_transcript`.** The video has no captions, or `yt-dlp` is missing. Paste the transcript into the box on the source.
- **A source is `failed`.** The message under it says why (page blocked, PDF with no text layer, file too large). Fix it and use Retry.
- **A project submission fails to fetch.** Check that `gh` is installed and logged in (`gh auth status`) and can see the repo. `PROJECT_REPO_MAX_MB` caps the repo size.
- **Code challenges say the runner could not start.** The runner finds `packages/runner` from the working directory; set `LOOPWISE_RUNNER_DIR` if you start the app from somewhere else. Python takes about 1.3 s to start after each run, so a second Run within that time waits.
- **Port 3737 is in use.** Set `LOOPWISE_PORT` in `.env`, and update the app URL in the extension options.
- **Port 5433 is in use.** Another Postgres is on it. Change the port mapping in `docker-compose.yml` and `DATABASE_URL`.
- **The app answers 421.** Loopwise only accepts `127.0.0.1:<port>` and `localhost:<port>` as the host, by design. Use one of those addresses.
- **"Claude CLI is not logged in".** Run `claude` in a terminal, sign in, then retry. `pnpm smoke` exits 2 in this case (0 on success, 1 on failure).
- **Extension says 401.** The token in its options page does not match `LOOPWISE_CAPTURE_TOKEN` in `.env`.
