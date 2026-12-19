// Trusted comparison, run in the parent. Both sides are plain JSON values (parsed from text),
// so there are no prototypes, getters or cycles to worry about.

/** Numbers match when |a - b| <= tolerance * max(1, |a|, |b|); -0 equals 0. */
export function numbersEqual(a: number, b: number, tolerance: number): boolean {
  return Math.abs(a - b) <= tolerance * Math.max(1, Math.abs(a), Math.abs(b));
}

export function jsonDeepEqual(a: unknown, b: unknown, tolerance = 0): boolean {
  if (a === b) return true;
  if (typeof a === "number" && typeof b === "number") return numbersEqual(a, b, tolerance);
  if (typeof a !== typeof b || a === null || b === null) return false;
  if (typeof a !== "object") return false;
  const aIsArray = Array.isArray(a);
  if (aIsArray !== Array.isArray(b)) return false;
  if (aIsArray) {
    const left = a as unknown[];
    const right = b as unknown[];
    return (
      left.length === right.length && left.every((v, i) => jsonDeepEqual(v, right[i], tolerance))
    );
  }
  const left = a as Record<string, unknown>;
  const right = b as Record<string, unknown>;
  const keys = Object.keys(left);
  if (keys.length !== Object.keys(right).length) return false;
  return keys.every((k) => Object.hasOwn(right, k) && jsonDeepEqual(left[k], right[k], tolerance));
}

/** Lines as the learner sees them: trailing whitespace trimmed, trailing blank lines dropped. */
export function normalizeStdout(text: string): string[] {
  return normalizeLines(text.split("\n"));
}

/** The same normalisation for an already split list (the expected side). */
export function normalizeLines(lines: readonly string[]): string[] {
  const out = lines.map((line) => line.replace(/\s+$/u, ""));
  while (out.length > 0 && out[out.length - 1] === "") out.pop();
  return out;
}
