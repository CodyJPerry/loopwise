import type { PageSnapshot } from "../src/lib/types";

export function snapshot(overrides: Partial<PageSnapshot> = {}): PageSnapshot {
  return {
    url: "https://developer.mozilla.org/en-US/docs/Web/JavaScript/Guide/Closures",
    title: "Closures - JavaScript | MDN",
    siteName: "MDN Web Docs",
    selectionText: "",
    article: {
      title: "Closures",
      html: '<div><h2 id="lexical_scoping">Lexical scoping</h2><p>A closure is...</p></div>',
      text: "Lexical scoping\nA closure is...",
      siteName: null,
    },
    fullText: "Skip to main content\nClosures\nLexical scoping\nA closure is...",
    articleError: null,
    ...overrides,
  };
}

export const CAPTURED_AT = new Date("2026-12-19T10:00:00.000Z");
