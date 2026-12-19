# Loopwise capture extension

A Chrome (Manifest V3) extension that sends the page you are reading, in your own logged-in
browser, to the Loopwise app running on this computer. It reads only the tab you capture, only
when you open the popup, and never reads cookies.

## Build

```bash
pnpm install                      # from the repo root
pnpm --filter extension build     # writes apps/extension/dist
pnpm --filter extension watch     # rebuilds on change (reload the extension after edits)
pnpm --filter extension test      # unit tests (Vitest)
pnpm --filter extension typecheck
```

`dist/` contains `manifest.json`, `popup.html/js`, `options.html/js`, `styles.css`,
`capture.js` (the injected script, bundling `@mozilla/readability`) and `icons/` (drawn by
`scripts/make-icons.mjs`, no external assets).

## Load it in Chrome

1. Open `chrome://extensions` and turn on **Developer mode** (top right).
2. Click **Load unpacked** and choose `apps/extension/dist`.
3. Pin **Loopwise capture** from the puzzle-piece menu so the icon stays in the toolbar.
4. The options page opens from the popup's **Options** link (or the extension's **Details** page).
   Paste the value of `LOOPWISE_CAPTURE_TOKEN` from the repo's `.env` (created by `pnpm setup`)
   and click **Save**, then **Test connection**.
5. After rebuilding, click the reload arrow on the extension card.

The app address defaults to `http://127.0.0.1:3737`. Another port on `127.0.0.1` or `localhost`
works too: on Save, Chrome asks once for permission to reach that origin.

To capture local `file://` pages, turn on **Allow access to file URLs** on the extension's
Details page.

## How it works

- **Popup** (`src/popup.ts`): checks settings, rejects pages Chrome will not let extensions read,
  then in parallel injects `capture.js` into the top frame and loads topics from
  `GET /api/capture/topics`. You pick a topic (or "New topic..." with a title and depth) and a
  mode, and **Send** posts to `POST /api/capture`.
- **Capture** (`src/capture.ts`): runs Readability on `document.cloneNode(true)` (the live page
  is never modified) and also records the current selection and `document.body.innerText`, so
  the popup can offer every mode from one injection.
- **Modes**: _Article_ (Readability html and text, default), _Selection_ (offered and preselected
  when text is highlighted), _Full text_ (all visible text, the fallback when Readability finds no
  article).
- **YouTube** watch, `youtu.be` and Shorts URLs are sent as usual with a note that Loopwise
  fetches the captions itself; the server ignores the page text for them.
- **Validation**: the payload is checked in the popup with the CSP-safe precompiled validator from
  `contracts/capture` (the same `schemas/capture.schema.json` the server uses), plus the app's
  5 MB body limit. Problems are listed above the Send button.
- All `chrome.*` calls live in `src/lib/chrome.ts`; everything else in `src/lib/` is pure and
  unit-tested.

Permissions: `activeTab`, `scripting`, `storage`; host access only to `http://127.0.0.1:3737/*`
and `http://localhost:3737/*`, with other local ports as optional host permissions. MVP limit:
top frame only, so a course player that renders lessons in an iframe may capture just the outer
page. Use Selection or Full text there.

## Manual test checklist

Start the app first (`pnpm dev` at the repo root).

- [ ] Loads at `chrome://extensions` with no errors on the card.
- [ ] Before a token is saved, the popup says to paste the token and offers **Open Options**.
- [ ] Options: a wrong token, then **Test connection**, shows "Loopwise rejected the token".
      The right token shows "Connected. N topics found."
- [ ] Options: `https://...` or a non-local host is refused with a clear message.
- [ ] Article page (for example the MDN Closures guide): popup shows the page title and URL,
      topics, Article preselected. Send shows "Sent" and **Open topic** opens
      `/topics/<id>` where the source appears and moves to ready.
- [ ] Highlight a paragraph, open the popup: Selection is offered and preselected; sending creates
      a source containing only that text.
- [ ] "New topic..." with a title and depth creates the topic and adds the source to it. A blank
      title shows "Give the new topic a title."
- [ ] A page Readability cannot parse (a web app dashboard, a search results page): Article is
      disabled with a hint and Full text is preselected.
- [ ] YouTube watch page: the note "YouTube: captions will be fetched by Loopwise" shows, and the
      source is ingested from captions.
- [ ] A page behind a login (a course or paywalled article you are signed in to) captures the
      content you can see.
- [ ] `chrome://extensions`, the Chrome Web Store, `view-source:` and a `file://` page (without the
      toggle) each show a clear "cannot be captured" message.
- [ ] Stop the app and open the popup: "Cannot reach Loopwise at ..." with **Try again**.
- [ ] Change the token in `.env` (restart the app) without updating Options: the popup reports the
      rejected token and links to Options.
- [ ] Keyboard only: Tab reaches the topic picker, title, depth, mode radios (arrow keys switch)
      and Send; Enter submits.
