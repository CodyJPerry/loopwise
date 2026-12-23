/**
 * The Loopwise mark: a line that loops once, then climbs to a dot (practice, then progress).
 * Drawn on a 32 by 32 grid. `app/icon.svg` repeats these values as a static file, and
 * `test/brand.test.ts` keeps the two in step.
 */
export const BRAND_TILE = "#0f766e";
export const BRAND_LINE = "#ffffff";
export const BRAND_DOT = "#5eead4";
export const BRAND_LOOP_PATH =
  "M6 23.2 C11 23.2 16.6 21.6 18.6 17.4 C20.3 13.8 17.3 11.2 14.6 12.6 C12 14 12.6 17.8 15.8 18.9 C19 20 22.2 16.4 23.7 12.2";
export const BRAND_DOT_CENTER = { cx: 24.7, cy: 8.9, r: 2.3 } as const;

/**
 * The full mark as a standalone SVG document. `square` drops the rounded corners for the Apple
 * touch icon, because iOS applies its own corner mask.
 */
export function brandMarkSvg({ square = false }: { square?: boolean } = {}): string {
  const { cx, cy, r } = BRAND_DOT_CENTER;
  return [
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32">',
    `<rect width="32" height="32"${square ? "" : ' rx="8"'} fill="${BRAND_TILE}"/>`,
    `<path d="${BRAND_LOOP_PATH}" fill="none" stroke="${BRAND_LINE}" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"/>`,
    `<circle cx="${cx}" cy="${cy}" r="${r}" fill="${BRAND_DOT}"/>`,
    "</svg>",
  ].join("");
}
