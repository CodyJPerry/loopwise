// The only module that touches chrome.* APIs. Everything else stays pure and unit-testable.
import { CAPTURE_GLOBAL } from "./constants";
import { parseSettings, SETTINGS_KEYS } from "./settings";
import type { PageSnapshot, Settings } from "./types";

export interface ActiveTab {
  id: number;
  url: string | undefined;
  title: string | undefined;
}

export async function getActiveTab(): Promise<ActiveTab | null> {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab || tab.id === undefined) return null;
  return { id: tab.id, url: tab.url, title: tab.title };
}

export function isFileAccessAllowed(): Promise<boolean> {
  return chrome.extension.isAllowedFileSchemeAccess();
}

export async function loadSettings(): Promise<Settings> {
  const stored = await chrome.storage.local.get([...SETTINGS_KEYS]);
  return parseSettings(stored);
}

export async function saveSettings(update: Partial<Settings>): Promise<void> {
  await chrome.storage.local.set(update);
}

export function hasOriginPermission(pattern: string): Promise<boolean> {
  return chrome.permissions.contains({ origins: [pattern] });
}

/** Must be called from a user gesture (a click handler). */
export function requestOriginPermission(pattern: string): Promise<boolean> {
  return chrome.permissions.request({ origins: [pattern] });
}

export function openOptionsPage(): Promise<void> {
  return chrome.runtime.openOptionsPage();
}

export async function openTab(url: string): Promise<void> {
  await chrome.tabs.create({ url });
}

/**
 * Injects the bundled capture script into the tab's top frame, then calls the function it
 * installed. Two steps because a bundled file's completion value is not a reliable return value.
 */
export async function snapshotTab(tabId: number): Promise<PageSnapshot> {
  await chrome.scripting.executeScript({ target: { tabId }, files: ["capture.js"] });
  const [frame] = await chrome.scripting.executeScript({
    target: { tabId },
    func: (globalName: string) => {
      const snapshot = (globalThis as Record<string, unknown>)[globalName];
      if (typeof snapshot !== "function") throw new Error("Capture script did not load.");
      return (snapshot as () => unknown)();
    },
    args: [CAPTURE_GLOBAL],
  });
  if (!frame || frame.result === undefined || frame.result === null) {
    throw new Error("The page did not return anything to capture.");
  }
  return frame.result as PageSnapshot;
}
