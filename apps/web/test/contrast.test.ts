import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// WCAG contrast over the page tokens in globals.css, in both themes, for every text and
// background pair the components use. Reads the CSS itself, so a token edit cannot drift from
// these claims. The always-dark code surface has its own test (code-surface-contrast.test.ts).

const CSS = readFileSync(path.join(import.meta.dirname, "../src/app/globals.css"), "utf8").replace(
  /\/\*[\s\S]*?\*\//g,
  "",
);

type Theme = "light" | "dark";

/** Top-level :root and .dark declarations, later blocks winning, as in the cascade. */
function tokens(): Record<Theme, Map<string, string>> {
  const light = new Map<string, string>();
  const dark = new Map<string, string>();
  for (const block of CSS.matchAll(/(?:^|\n)(:root|\.dark)\s*\{([^{}]*)\}/g)) {
    const target = block[1] === ":root" ? light : dark;
    for (const decl of block[2]!.matchAll(/--([\w-]+)\s*:\s*([^;]+);/g)) {
      target.set(decl[1]!, decl[2]!.trim());
    }
  }
  return { light, dark };
}
const TOKENS = tokens();

function hex(theme: Theme, name: string): string {
  const raw = (theme === "dark" ? TOKENS.dark.get(name) : undefined) ?? TOKENS.light.get(name);
  if (!raw) throw new Error(`--${name} is not defined`);
  const ref = /^var\(--([\w-]+)\)$/.exec(raw);
  if (ref) return hex(theme, ref[1]!);
  if (!/^#[0-9a-f]{6}$/i.test(raw)) throw new Error(`--${name} is not a 6-digit hex: ${raw}`);
  return raw;
}

const channels = (color: string) => [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16));
const toHex = (rgb: number[]) =>
  `#${rgb.map((v) => Math.round(v).toString(16).padStart(2, "0")).join("")}`;
/** `fg` at `alpha` over `bg`, as Tailwind's `/NN` opacity modifier renders it. */
const over = (fg: string, alpha: number, bg: string) =>
  toHex(channels(fg).map((v, i) => v * alpha + channels(bg)[i]! * (1 - alpha)));

function luminance(color: string): number {
  const [r, g, b] = channels(color).map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}
export function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
}

type Pair = {
  text: string;
  on: string;
  alpha?: { token: string; amount: number };
  textAlpha?: number;
};

/** Text tokens on the surfaces they appear on (from a sweep of className usage). */
const PAIRS: Pair[] = [
  ...["foreground", "muted-foreground", "ink-muted", "primary", "destructive"].flatMap((text) =>
    ["background", "card", "muted"].map((on) => ({ text, on })),
  ),
  ...["status-idle", "status-busy", "status-action", "status-ready", "status-failed"].flatMap(
    (text) => ["background", "card"].map((on) => ({ text, on })),
  ),
  // Status pills: the status colour as text on a 10% wash of itself over the card.
  ...["status-busy", "status-action"].map((t) => ({
    text: t,
    on: "card",
    alpha: { token: t, amount: 0.1 },
  })),
  { text: "primary-foreground", on: "primary" },
  { text: "primary-foreground", on: "primary-hover" },
  { text: "secondary-foreground", on: "secondary" },
  { text: "teal-ink", on: "teal-soft" },
  { text: "teal-ink", on: "teal-soft", textAlpha: 0.85 },
  { text: "foreground", on: "teal-soft" },
  { text: "primary", on: "teal-soft" },
  { text: "background", on: "foreground" },
  { text: "ink-panel-foreground", on: "ink-panel" },
  { text: "ink-panel-muted", on: "ink-panel" },
  { text: "ink-panel-link", on: "ink-panel" },
  { text: "ink-panel-accent", on: "ink-panel" },
  { text: "ink-panel-accent-foreground", on: "ink-panel-accent" },
  { text: "ink-panel-accent-foreground", on: "ink-panel-accent-hover" },
  ...[1, 2, 3, 4, 5].map((n) => ({ text: `heat-${n}-ink`, on: `heat-${n}` })),
];

const label = (p: Pair) =>
  `${p.text}${p.textAlpha ? `/${p.textAlpha * 100}` : ""} on ${
    p.alpha ? `${p.alpha.token}/${p.alpha.amount * 100} over ${p.on}` : p.on
  }`;

function ratioFor(theme: Theme, p: Pair): number {
  let bg = hex(theme, p.on);
  if (p.alpha) bg = over(hex(theme, p.alpha.token), p.alpha.amount, bg);
  const fg = p.textAlpha ? over(hex(theme, p.text), p.textAlpha, bg) : hex(theme, p.text);
  return contrast(fg, bg);
}

describe("page token contrast", () => {
  for (const theme of ["light", "dark"] as const) {
    it(`every text pair in use reaches 4.5:1 in ${theme}`, () => {
      const failures = PAIRS.map((p) => ({ pair: label(p), ratio: ratioFor(theme, p) }))
        .filter((r) => r.ratio < 4.5)
        .map((r) => `${r.pair}: ${r.ratio.toFixed(2)}`);
      expect(failures).toEqual([]);
    });
  }

  it("keeps the ink panel tokens identical in both themes (the panel is always dark)", () => {
    for (const name of [
      "ink-panel-foreground",
      "ink-panel-muted",
      "ink-panel-link",
      "ink-panel-accent",
      "ink-panel-accent-foreground",
      "ink-panel-accent-hover",
      "ink-panel-track",
    ]) {
      expect(hex("dark", name), name).toBe(hex("light", name));
    }
  });

  it("orders the heatmap ramp away from the page: lighter to darker in light, the reverse in dark", () => {
    const steps = (theme: Theme) => [1, 2, 3, 4, 5].map((n) => hex(theme, `heat-${n}`));
    for (const theme of ["light", "dark"] as const) {
      const page = hex(theme, "card");
      const distance = steps(theme).map((c) => contrast(c, page));
      // Each step stands further from the card than the last, so stronger always reads stronger.
      for (let i = 1; i < distance.length; i++) {
        expect(distance[i]!, `${theme} step ${i + 1}`).toBeGreaterThan(distance[i - 1]!);
      }
    }
  });

  it("computes the WCAG ratio correctly", () => {
    expect(contrast("#000000", "#ffffff")).toBeCloseTo(21, 5);
    expect(contrast("#777777", "#ffffff")).toBeCloseTo(4.48, 2);
  });
});
