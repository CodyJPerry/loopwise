// Theme preference and resolution, shared by the no-flash head script (app/layout.tsx) and the
// switch (components/theme-switch.tsx). Pure apart from `applyTheme`, which takes the element.

export type ThemePreference = "light" | "dark" | "system";
export type ResolvedTheme = "light" | "dark";

export const THEME_PREFERENCES: readonly ThemePreference[] = ["light", "dark", "system"];
export const THEME_STORAGE_KEY = "loopwise-theme";
export const DARK_QUERY = "(prefers-color-scheme: dark)";
/** Set on <html> with the preference (not the resolved theme), so the switch styles its choice. */
export const PREFERENCE_ATTRIBUTE = "data-theme-pref";
const DARK_CLASS = "dark";

/** A stored value as a preference; anything unknown (or nothing stored) means follow the system. */
export function parsePreference(raw: string | null | undefined): ThemePreference {
  return raw === "light" || raw === "dark" ? raw : "system";
}

export function resolveTheme(preference: ThemePreference, systemDark: boolean): ResolvedTheme {
  if (preference === "system") return systemDark ? "dark" : "light";
  return preference;
}

/** The `dark` class and the preference attribute on the root element; returns the theme. */
export function applyTheme(
  root: Pick<HTMLElement, "classList" | "setAttribute">,
  preference: ThemePreference,
  systemDark: boolean,
): ResolvedTheme {
  const theme = resolveTheme(preference, systemDark);
  root.classList.toggle(DARK_CLASS, theme === "dark");
  root.setAttribute(PREFERENCE_ATTRIBUTE, preference);
  return theme;
}

/**
 * The head script: the same rules as `parsePreference`, `resolveTheme` and `applyTheme`, as a
 * constant string (no user data is interpolated, only the constants above). It must stay a
 * plain inline script in <head> (React hoists the stylesheet above it; the script still runs
 * before first paint). If a CSP is added later, this
 * script needs its hash. The try/catch covers storage that throws (blocked cookies).
 */
export const THEME_SCRIPT = `(function(){try{var p=localStorage.getItem(${JSON.stringify(THEME_STORAGE_KEY)});if(p!=="light"&&p!=="dark")p="system";var d=p==="dark"||(p==="system"&&matchMedia(${JSON.stringify(DARK_QUERY)}).matches);var r=document.documentElement;r.classList.toggle(${JSON.stringify(DARK_CLASS)},d);r.setAttribute(${JSON.stringify(PREFERENCE_ATTRIBUTE)},p)}catch(e){}})()`;
