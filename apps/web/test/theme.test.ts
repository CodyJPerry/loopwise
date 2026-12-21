import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ThemeSwitch } from "@/components/theme-switch";
import {
  applyTheme,
  DARK_QUERY,
  parsePreference,
  PREFERENCE_ATTRIBUTE,
  resolveTheme,
  THEME_PREFERENCES,
  THEME_SCRIPT,
  THEME_STORAGE_KEY,
  type ThemePreference,
} from "@/lib/theme";

/** A root element stand-in: a class set and attributes. */
function fakeRoot() {
  const classes = new Set<string>();
  const attributes = new Map<string, string>();
  return {
    classes,
    attributes,
    classList: {
      toggle: (name: string, on?: boolean) => {
        if (on ?? !classes.has(name)) classes.add(name);
        else classes.delete(name);
        return classes.has(name);
      },
    } as unknown as DOMTokenList,
    setAttribute: (name: string, value: string) => void attributes.set(name, value),
  };
}

/** Runs the real head script against a stored value and an OS appearance. */
function runScript(stored: string | null, systemDark: boolean, storageThrows = false) {
  const root = fakeRoot();
  const queries: string[] = [];
  const localStorage = {
    getItem: (key: string) => {
      if (storageThrows) throw new Error("blocked");
      return key === THEME_STORAGE_KEY ? stored : null;
    },
  };
  const matchMedia = (query: string) => {
    queries.push(query);
    return { matches: systemDark };
  };
  new Function("localStorage", "matchMedia", "document", THEME_SCRIPT)(localStorage, matchMedia, {
    documentElement: root,
  });
  return { root, queries };
}

const STORED: (string | null)[] = ["light", "dark", "system", null, "", "DARK", "blue"];

describe("theme preference", () => {
  it("parses light and dark, and treats anything else as system", () => {
    expect(parsePreference("light")).toBe("light");
    expect(parsePreference("dark")).toBe("dark");
    for (const raw of ["system", null, undefined, "", "Dark", " dark", "blue"]) {
      expect(parsePreference(raw)).toBe("system");
    }
  });

  it("resolves every preference against both OS appearances", () => {
    const table: [ThemePreference, boolean, "light" | "dark"][] = [
      ["light", false, "light"],
      ["light", true, "light"],
      ["dark", false, "dark"],
      ["dark", true, "dark"],
      ["system", false, "light"],
      ["system", true, "dark"],
    ];
    for (const [pref, systemDark, expected] of table) {
      expect(resolveTheme(pref, systemDark)).toBe(expected);
    }
    expect(THEME_PREFERENCES).toEqual(["light", "dark", "system"]);
  });

  it("applyTheme sets the dark class and the preference attribute, and clears dark again", () => {
    const root = fakeRoot();
    expect(applyTheme(root, "system", true)).toBe("dark");
    expect(root.classes.has("dark")).toBe(true);
    expect(root.attributes.get(PREFERENCE_ATTRIBUTE)).toBe("system");
    expect(applyTheme(root, "light", true)).toBe("light");
    expect(root.classes.has("dark")).toBe(false);
    expect(root.attributes.get(PREFERENCE_ATTRIBUTE)).toBe("light");
  });
});

describe("theme head script", () => {
  it("matches parsePreference, resolveTheme and applyTheme for every stored value and OS", () => {
    for (const stored of STORED) {
      for (const systemDark of [false, true]) {
        const { root } = runScript(stored, systemDark);
        const expected = fakeRoot();
        applyTheme(expected, parsePreference(stored), systemDark);
        expect([...root.classes], `${stored} ${systemDark}`).toEqual([...expected.classes]);
        expect(root.attributes).toEqual(expected.attributes);
      }
    }
  });

  it("asks the OS only when following the system, with the shared query", () => {
    expect(runScript("dark", true).queries).toEqual([]);
    expect(runScript(null, true).queries).toEqual([DARK_QUERY]);
  });

  it("leaves the page alone when storage throws", () => {
    const { root } = runScript("dark", true, true);
    expect(root.classes.size).toBe(0);
    expect(root.attributes.size).toBe(0);
  });

  it("is a constant: nothing but the shared constants is interpolated", () => {
    expect(THEME_SCRIPT).not.toMatch(/\$\{|<\/script/i);
    expect(THEME_SCRIPT).toContain(JSON.stringify(THEME_STORAGE_KEY));
  });
});

describe("theme switch", () => {
  it("is a labelled radio group of Light, Dark and System, with one tab stop", () => {
    const html = renderToStaticMarkup(createElement(ThemeSwitch));
    expect(html).toContain('role="radiogroup" aria-label="Theme"');
    const radios = [...html.matchAll(/<button[^>]*role="radio"[^>]*>/g)].map((m) => m[0]);
    expect(radios.map((r) => /aria-label="(\w+)"/.exec(r)?.[1])).toEqual([
      "Light",
      "Dark",
      "System",
    ]);
    // Before hydration React assumes System; the CSS shows the stored choice from <html>.
    expect(radios.filter((r) => r.includes('tabindex="0"'))).toHaveLength(1);
    expect(radios.find((r) => r.includes('aria-checked="true"'))).toContain('aria-label="System"');
  });
});
