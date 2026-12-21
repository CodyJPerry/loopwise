"use client";

import { useEffect, useRef, useSyncExternalStore } from "react";
import { Monitor, Moon, Sun, type LucideIcon } from "lucide-react";
import {
  applyTheme,
  DARK_QUERY,
  parsePreference,
  THEME_STORAGE_KEY,
  type ThemePreference,
} from "@/lib/theme";
import { cn } from "@/lib/utils";

type Option = { value: ThemePreference; label: string; Icon: LucideIcon; chosen: string };

// The chosen look comes from the preference attribute the head script sets on <html>, so it is
// right on first paint, before React knows the stored value. Literal strings for Tailwind.
const OPTIONS: Option[] = [
  {
    value: "light",
    label: "Light",
    Icon: Sun,
    chosen:
      "[html[data-theme-pref=light]_&]:bg-card [html[data-theme-pref=light]_&]:text-primary [html[data-theme-pref=light]_&]:shadow-sm",
  },
  {
    value: "dark",
    label: "Dark",
    Icon: Moon,
    chosen:
      "[html[data-theme-pref=dark]_&]:bg-card [html[data-theme-pref=dark]_&]:text-primary [html[data-theme-pref=dark]_&]:shadow-sm",
  },
  {
    value: "system",
    label: "System",
    Icon: Monitor,
    chosen:
      "[html[data-theme-pref=system]_&]:bg-card [html[data-theme-pref=system]_&]:text-primary [html[data-theme-pref=system]_&]:shadow-sm",
  },
];

// The preference lives in localStorage; this tab's changes announce themselves with an event,
// other tabs through `storage`.
const CHANGE_EVENT = "loopwise-theme-change";

function readPreference(): ThemePreference {
  try {
    return parsePreference(localStorage.getItem(THEME_STORAGE_KEY));
  } catch {
    return "system";
  }
}

function subscribe(onChange: () => void) {
  window.addEventListener(CHANGE_EVENT, onChange);
  window.addEventListener("storage", onChange);
  return () => {
    window.removeEventListener(CHANGE_EVENT, onChange);
    window.removeEventListener("storage", onChange);
  };
}

/** Swaps the theme without every `transition-colors` element animating to its new colour. */
function applyWithoutTransitions(preference: ThemePreference) {
  const pause = document.createElement("style");
  pause.textContent = "*,*::before,*::after{transition:none!important}";
  document.head.appendChild(pause);
  applyTheme(document.documentElement, preference, matchMedia(DARK_QUERY).matches);
  // Reading a computed style forces the restyle before the transitions come back.
  void getComputedStyle(document.body).color;
  pause.remove();
}

function choose(preference: ThemePreference) {
  try {
    if (preference === "system") localStorage.removeItem(THEME_STORAGE_KEY);
    else localStorage.setItem(THEME_STORAGE_KEY, preference);
  } catch {
    // Storage blocked: the choice still applies to this page.
  }
  applyWithoutTransitions(preference);
  window.dispatchEvent(new Event(CHANGE_EVENT));
}

/**
 * Light, Dark or System, remembered per browser. A radio group: Tab reaches the chosen option,
 * arrow keys move and choose, as with native radios. On System it follows the OS appearance live.
 */
export function ThemeSwitch({ className }: { className?: string }) {
  // The server cannot know the stored value; React's state catches up after hydration while the
  // CSS above already shows the right choice.
  const preference = useSyncExternalStore(subscribe, readPreference, () => "system" as const);
  const buttons = useRef<(HTMLButtonElement | null)[]>([]);

  // Another tab's choice, and the OS appearance while on System.
  useEffect(() => {
    applyWithoutTransitions(preference);
    if (preference !== "system") return;
    const media = matchMedia(DARK_QUERY);
    const follow = () => applyWithoutTransitions("system");
    media.addEventListener("change", follow);
    return () => media.removeEventListener("change", follow);
  }, [preference]);

  function onKeyDown(event: React.KeyboardEvent, index: number) {
    const step =
      event.key === "ArrowRight" || event.key === "ArrowDown"
        ? 1
        : event.key === "ArrowLeft" || event.key === "ArrowUp"
          ? -1
          : 0;
    if (step === 0) return;
    event.preventDefault();
    const next = (index + step + OPTIONS.length) % OPTIONS.length;
    choose(OPTIONS[next]!.value);
    buttons.current[next]?.focus();
  }

  return (
    <div
      role="radiogroup"
      aria-label="Theme"
      className={cn("flex shrink-0 items-center gap-0.5 rounded-full bg-muted p-0.5", className)}
    >
      {OPTIONS.map(({ value, label, Icon, chosen }, i) => {
        const checked = value === preference;
        return (
          <button
            key={value}
            ref={(el) => {
              buttons.current[i] = el;
            }}
            type="button"
            role="radio"
            aria-checked={checked}
            aria-label={label}
            title={label}
            tabIndex={checked ? 0 : -1}
            onClick={() => choose(value)}
            onKeyDown={(event) => onKeyDown(event, i)}
            className={cn(
              "flex size-8 items-center justify-center rounded-full text-ink-muted transition-colors hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring",
              chosen,
            )}
          >
            <Icon aria-hidden className="size-4" />
          </button>
        );
      })}
    </div>
  );
}
