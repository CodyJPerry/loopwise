import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  BRAND_DOT,
  BRAND_DOT_CENTER,
  BRAND_LINE,
  BRAND_LOOP_PATH,
  BRAND_TILE,
  brandMarkSvg,
} from "@/lib/brand";

const ICON_SVG = readFileSync(join(__dirname, "../src/app/icon.svg"), "utf8");

describe("brand mark", () => {
  it("keeps the static favicon in step with the brand constants", () => {
    expect(ICON_SVG).toContain(`d="${BRAND_LOOP_PATH}"`);
    expect(ICON_SVG).toContain(`fill="${BRAND_TILE}"`);
    expect(ICON_SVG).toContain(`stroke="${BRAND_LINE}"`);
    const { cx, cy, r } = BRAND_DOT_CENTER;
    expect(ICON_SVG).toContain(`<circle cx="${cx}" cy="${cy}" r="${r}" fill="${BRAND_DOT}"/>`);
  });

  it("draws the favicon exactly as brandMarkSvg does", () => {
    expect(ICON_SVG.trim()).toBe(brandMarkSvg());
  });

  it("squares the corners only for the Apple touch icon", () => {
    expect(brandMarkSvg()).toContain('rx="8"');
    expect(brandMarkSvg({ square: true })).not.toContain("rx=");
  });
});
