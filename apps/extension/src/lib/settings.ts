// Settings stored in chrome.storage.local, parsed defensively because storage is untyped.
import type { Settings } from "./types";
import { DEFAULT_APP_URL } from "./urls";

export const SETTINGS_KEYS = ["appUrl", "token", "lastTopicId"] as const;

export function parseSettings(stored: Record<string, unknown>): Settings {
  const appUrl =
    typeof stored.appUrl === "string" && stored.appUrl !== "" ? stored.appUrl : DEFAULT_APP_URL;
  const token = typeof stored.token === "string" ? stored.token.trim() : "";
  const settings: Settings = { appUrl, token };
  if (typeof stored.lastTopicId === "string" && stored.lastTopicId !== "") {
    settings.lastTopicId = stored.lastTopicId;
  }
  return settings;
}

export function isConfigured(settings: Settings): boolean {
  return settings.token !== "";
}
