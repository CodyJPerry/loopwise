// Popup: read the page, load topics, let the user pick a topic and mode, then send the capture.
import { LoopwiseApi, type ApiError } from "./lib/api";
import {
  getActiveTab,
  isFileAccessAllowed,
  loadSettings,
  openOptionsPage,
  saveSettings,
  snapshotTab,
} from "./lib/chrome";
import { defaultMode, modeOptions, preparePayload, resultForMode } from "./lib/payload";
import { isConfigured } from "./lib/settings";
import type { CaptureMode, Depth, PageSnapshot, Settings, Topic, TopicChoice } from "./lib/types";
import { checkPageAccess, isYouTubeVideoUrl, topicPageUrl } from "./lib/urls";

const NEW_TOPIC_VALUE = "__new__";

interface MessageAction {
  label: string;
  run?: () => void;
  href?: string;
  quiet?: boolean;
}

interface ReadyContext {
  settings: Settings;
  api: LoopwiseApi;
  snapshot: PageSnapshot;
}

function byId<T extends HTMLElement>(id: string): T {
  const element = document.getElementById(id);
  if (!element) throw new Error(`Popup markup is missing #${id}`);
  return element as T;
}

const view = {
  pageCard: byId<HTMLElement>("page-card"),
  pageTitle: byId<HTMLElement>("page-title"),
  pageUrl: byId<HTMLElement>("page-url"),
  youtubeNote: byId<HTMLElement>("youtube-note"),
  message: byId<HTMLElement>("message"),
  messageText: byId<HTMLElement>("message-text"),
  messageActions: byId<HTMLElement>("message-actions"),
  form: byId<HTMLFormElement>("capture-form"),
  topic: byId<HTMLSelectElement>("topic"),
  newTopicFields: byId<HTMLElement>("new-topic-fields"),
  newTopicTitle: byId<HTMLInputElement>("new-topic-title"),
  newTopicDepth: byId<HTMLSelectElement>("new-topic-depth"),
  modes: byId<HTMLElement>("modes"),
  formErrors: byId<HTMLUListElement>("form-errors"),
  send: byId<HTMLButtonElement>("send"),
};

// Rendering ------------------------------------------------------------------------------------

function showMessage(
  text: string,
  options: { tone?: "info" | "warn" | "error" | "ok"; actions?: MessageAction[] } = {},
): void {
  const tone = options.tone ?? "info";
  view.message.hidden = false;
  view.message.className = tone === "info" ? "panel" : `panel ${tone}`;
  view.message.setAttribute("role", tone === "error" ? "alert" : "status");
  view.messageText.textContent = text;
  view.messageActions.replaceChildren(...(options.actions ?? []).map(renderAction));
}

function renderAction(action: MessageAction): HTMLElement {
  if (action.href) {
    const link = document.createElement("a");
    link.className = action.quiet ? "button quiet" : "button";
    link.href = action.href;
    link.target = "_blank";
    link.rel = "noopener";
    link.textContent = action.label;
    return link;
  }
  const button = document.createElement("button");
  button.type = "button";
  button.className = action.quiet ? "quiet" : "";
  button.textContent = action.label;
  if (action.run) button.addEventListener("click", action.run);
  return button;
}

function hideMessage(): void {
  view.message.hidden = true;
}

function showPage(url: string | undefined, title: string | undefined): void {
  if (!url && !title) return;
  view.pageCard.hidden = false;
  view.pageTitle.textContent = title || "Untitled page";
  view.pageUrl.textContent = url ?? "";
  view.pageUrl.title = url ?? "";
  view.youtubeNote.hidden = !(url && isYouTubeVideoUrl(url));
}

function renderTopics(topics: Topic[], lastTopicId: string | undefined, pageTitle: string): void {
  const options = topics.map((topic) => new Option(topic.title, topic.id));
  options.push(new Option("New topic...", NEW_TOPIC_VALUE));
  view.topic.replaceChildren(...options);

  const remembered = topics.some((topic) => topic.id === lastTopicId);
  view.topic.value = remembered && lastTopicId ? lastTopicId : (topics[0]?.id ?? NEW_TOPIC_VALUE);
  view.newTopicTitle.value = pageTitle.slice(0, 200);
  syncNewTopicFields();
}

function syncNewTopicFields(): void {
  view.newTopicFields.hidden = view.topic.value !== NEW_TOPIC_VALUE;
}

function renderModes(snapshot: PageSnapshot): void {
  const selected = defaultMode(snapshot);
  const items = modeOptions(snapshot).map((option) => {
    const label = document.createElement("label");
    label.className = "mode";

    const input = document.createElement("input");
    input.type = "radio";
    input.name = "mode";
    input.value = option.mode;
    input.disabled = !option.available;
    input.checked = option.mode === selected;

    const name = document.createElement("span");
    name.className = "mode-name";
    name.textContent = option.label;

    const hint = document.createElement("span");
    hint.className = "mode-hint";
    hint.textContent = option.hint;

    label.append(input, name, hint);
    return label;
  });
  view.modes.replaceChildren(...items);
}

function showFormErrors(errors: string[]): void {
  view.formErrors.hidden = errors.length === 0;
  view.formErrors.replaceChildren(
    ...errors.map((error) => {
      const item = document.createElement("li");
      item.textContent = error;
      return item;
    }),
  );
}

function setSending(sending: boolean): void {
  view.send.disabled = sending;
  view.send.textContent = sending ? "Sending..." : "Send to Loopwise";
  for (const control of view.form.querySelectorAll<HTMLInputElement | HTMLSelectElement>(
    "input, select",
  )) {
    if (sending) {
      control.dataset.wasDisabled = String(control.disabled);
      control.disabled = true;
    } else {
      control.disabled = control.dataset.wasDisabled === "true";
    }
  }
}

// Reading the form -----------------------------------------------------------------------------

function selectedMode(): CaptureMode | null {
  const checked = view.modes.querySelector<HTMLInputElement>('input[name="mode"]:checked');
  return (checked?.value as CaptureMode | undefined) ?? null;
}

function topicChoice(): TopicChoice {
  if (view.topic.value === NEW_TOPIC_VALUE) {
    return {
      kind: "new",
      title: view.newTopicTitle.value,
      depth: view.newTopicDepth.value as Depth,
    };
  }
  return { kind: "existing", topicId: view.topic.value };
}

// Flow -----------------------------------------------------------------------------------------

function apiErrorActions(error: ApiError, retry: () => void): MessageAction[] {
  if (error.kind === "unauthorized") return [{ label: "Open Options", run: openOptions }];
  if (error.kind === "unreachable") {
    return [
      { label: "Try again", run: retry },
      { label: "Options", run: openOptions, quiet: true },
    ];
  }
  return [{ label: "Try again", run: retry }];
}

function openOptions(): void {
  void openOptionsPage().then(() => window.close());
}

async function start(): Promise<void> {
  view.form.hidden = true;
  showMessage("Reading the page and loading your topics...");

  const settings = await loadSettings();
  if (!isConfigured(settings)) {
    showMessage("Connect the extension to Loopwise first: paste your capture token in Options.", {
      tone: "warn",
      actions: [{ label: "Open Options", run: openOptions }],
    });
    return;
  }

  const tab = await getActiveTab();
  showPage(tab?.url, tab?.title);
  const access = checkPageAccess(tab?.url, { fileAccessAllowed: await isFileAccessAllowed() });
  if (!tab || !access.ok) {
    showMessage(access.ok ? "There is no active tab to capture." : access.reason, { tone: "warn" });
    return;
  }

  const api = new LoopwiseApi(settings.appUrl, settings.token);
  const [snapshotResult, topicsResult] = await Promise.all([
    snapshotTab(tab.id).then(
      (snapshot) => ({ ok: true as const, snapshot }),
      (error: unknown) => ({ ok: false as const, message: describeInjectionError(error) }),
    ),
    api.listTopics(),
  ]);

  if (!topicsResult.ok) {
    showMessage(topicsResult.error.message, {
      tone: "error",
      actions: apiErrorActions(topicsResult.error, () => void start()),
    });
    return;
  }
  if (!snapshotResult.ok) {
    showMessage(snapshotResult.message, {
      tone: "error",
      actions: [{ label: "Try again", run: () => void start() }],
    });
    return;
  }

  showReady({ settings, api, snapshot: snapshotResult.snapshot }, topicsResult.value);
}

function describeInjectionError(error: unknown): string {
  const detail = error instanceof Error ? error.message : String(error);
  if (/cannot access|cannot be scripted|extensions gallery/i.test(detail)) {
    return "Chrome does not allow extensions to read this page.";
  }
  return `Could not read this page: ${detail}`;
}

function showReady(context: ReadyContext, topics: Topic[]): void {
  hideMessage();
  showPage(context.snapshot.url, context.snapshot.title);
  renderTopics(topics, context.settings.lastTopicId, context.snapshot.title);
  renderModes(context.snapshot);
  showFormErrors([]);
  view.form.hidden = false;
  view.topic.focus();

  view.topic.onchange = () => {
    syncNewTopicFields();
    if (view.topic.value === NEW_TOPIC_VALUE) view.newTopicTitle.focus();
  };
  view.form.onsubmit = (event) => {
    event.preventDefault();
    void send(context);
  };
}

async function send(context: ReadyContext): Promise<void> {
  const mode = selectedMode();
  if (!mode) {
    showFormErrors(["Choose what to capture."]);
    return;
  }
  const outcome = resultForMode(context.snapshot, mode);
  if (!outcome.ok) {
    showFormErrors([outcome.message]);
    return;
  }
  const prepared = preparePayload(outcome.result, topicChoice(), new Date());
  if (!prepared.ok) {
    showFormErrors(prepared.errors);
    return;
  }

  showFormErrors([]);
  setSending(true);
  const response = await context.api.sendCapture(prepared.payload);
  setSending(false);

  if (!response.ok) {
    showFormErrors([response.error.message]);
    if (response.error.kind === "unauthorized") {
      showMessage("Update the token in Options, then try again.", {
        tone: "error",
        actions: [{ label: "Open Options", run: openOptions }],
      });
    }
    return;
  }

  const { topicId } = response.value;
  if (topicId) await saveSettings({ lastTopicId: topicId });
  showSent(context.settings.appUrl, topicId);
}

function showSent(appUrl: string, topicId: string | null): void {
  view.form.hidden = true;
  const actions: MessageAction[] = topicId
    ? [{ label: "Open topic", href: topicPageUrl(appUrl, topicId) }]
    : [{ label: "Open Loopwise", href: appUrl }];
  actions.push({ label: "Done", run: () => window.close(), quiet: true });
  showMessage("Sent. Loopwise is reading it now.", { tone: "ok", actions });
}

byId<HTMLButtonElement>("open-options").addEventListener("click", openOptions);
start().catch((error: unknown) => {
  const detail = error instanceof Error ? error.message : String(error);
  showMessage(`Something went wrong: ${detail}`, { tone: "error" });
});
