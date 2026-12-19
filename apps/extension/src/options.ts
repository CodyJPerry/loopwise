// Options page: app address and capture token, stored in chrome.storage.local.
import { LoopwiseApi } from "./lib/api";
import {
  hasOriginPermission,
  loadSettings,
  requestOriginPermission,
  saveSettings,
} from "./lib/chrome";
import { normalizeAppUrl, originPattern } from "./lib/urls";

function byId<T extends HTMLElement>(id: string): T {
  const element = document.getElementById(id);
  if (!element) throw new Error(`Options markup is missing #${id}`);
  return element as T;
}

const form = byId<HTMLFormElement>("options-form");
const appUrlInput = byId<HTMLInputElement>("app-url");
const tokenInput = byId<HTMLInputElement>("token");
const showToken = byId<HTMLInputElement>("show-token");
const testButton = byId<HTMLButtonElement>("test");
const status = byId<HTMLElement>("status");

function setStatus(text: string, tone: "ok" | "error" | "info" = "info"): void {
  status.textContent = text;
  status.className = tone === "info" ? "status" : `status ${tone}`;
}

/**
 * Chrome only grants host permissions inside a user gesture, so the request is made before any
 * other await in the click handler. Built-in origins (port 3737) need no request.
 */
async function ensureOriginAccess(origin: string, needsPermission: boolean): Promise<boolean> {
  if (!needsPermission) return true;
  const pattern = originPattern(origin);
  const granted = await requestOriginPermission(pattern);
  return granted || (await hasOriginPermission(pattern));
}

async function save(): Promise<void> {
  const check = normalizeAppUrl(appUrlInput.value);
  if (!check.ok) {
    setStatus(check.reason, "error");
    appUrlInput.focus();
    return;
  }
  const allowed = await ensureOriginAccess(check.origin, check.needsPermission);
  if (!allowed) {
    setStatus(
      `Chrome permission for ${check.origin} was not granted, so nothing was saved.`,
      "error",
    );
    return;
  }

  const token = tokenInput.value.trim();
  appUrlInput.value = check.appUrl;
  tokenInput.value = token;
  await saveSettings({ appUrl: check.appUrl, token });
  setStatus(
    token ? "Saved." : "Saved, but the token is empty. Captures will be rejected.",
    token ? "ok" : "error",
  );
}

async function testConnection(): Promise<void> {
  const check = normalizeAppUrl(appUrlInput.value);
  if (!check.ok) {
    setStatus(check.reason, "error");
    return;
  }
  if (check.needsPermission && !(await hasOriginPermission(originPattern(check.origin)))) {
    setStatus(`Save first so Chrome can grant access to ${check.origin}.`, "error");
    return;
  }
  setStatus("Checking...");
  testButton.disabled = true;
  const result = await new LoopwiseApi(check.appUrl, tokenInput.value.trim()).listTopics();
  testButton.disabled = false;
  if (!result.ok) {
    setStatus(result.error.message, "error");
    return;
  }
  const count = result.value.length;
  setStatus(`Connected. ${count} ${count === 1 ? "topic" : "topics"} found.`, "ok");
}

async function init(): Promise<void> {
  const settings = await loadSettings();
  appUrlInput.value = settings.appUrl;
  tokenInput.value = settings.token;

  showToken.addEventListener("change", () => {
    tokenInput.type = showToken.checked ? "text" : "password";
  });
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    void save();
  });
  testButton.addEventListener("click", () => void testConnection());
}

void init();
