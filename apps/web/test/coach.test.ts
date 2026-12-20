import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { activeNavHref } from "@/components/app-header";
import { FocusBar } from "@/components/coach/focus-bar";
import { LockedCard } from "@/components/coach/locked-card";
import { Meter } from "@/components/coach/meter";
import { StatusPill, type Status } from "@/components/coach/status-pill";
import { StepCard } from "@/components/coach/step-card";

const DASHES = new RegExp(`[${String.fromCharCode(0x2013, 0x2014)}]`);
const html = (el: Parameters<typeof renderToStaticMarkup>[0]) => renderToStaticMarkup(el);
const text = (markup: string) => markup.replace(/<[^>]+>/g, "");

describe("header nav", () => {
  it("marks the section a page belongs to", () => {
    expect(activeNavHref("/")).toBe("/");
    expect(activeNavHref("/review")).toBe("/");
    expect(activeNavHref("/topics")).toBe("/topics");
    expect(activeNavHref("/topics/t1/modules/m1")).toBe("/topics");
    expect(activeNavHref("/sources/s1")).toBe("/topics");
    expect(activeNavHref("/library")).toBe("/library");
    expect(activeNavHref("/progress")).toBe("/progress");
    expect(activeNavHref("/programs")).toBe("/programs");
    expect(activeNavHref("/programs/new")).toBe("/programs");
    expect(activeNavHref("/programs/p1")).toBe("/programs");
    expect(activeNavHref("/nowhere")).toBeUndefined();
  });
});

describe("StatusPill", () => {
  it("always says the status in words, and Not Yet is never a failure", () => {
    const words: Record<Status, string> = {
      open: "Open",
      locked: "Locked",
      mastered: "Mastered",
      "needs-work": "Needs work",
      "not-yet": "Not Yet",
    };
    for (const [status, word] of Object.entries(words)) {
      const markup = html(createElement(StatusPill, { status: status as Status }));
      expect(text(markup)).toBe(word);
      expect(markup).not.toMatch(/fail/i);
    }
    expect(text(html(createElement(StatusPill, { status: "locked", label: "Opens in 3 h" })))).toBe(
      "Opens in 3 h",
    );
  });
});

describe("Meter", () => {
  it("exposes the value and the threshold to assistive tech, clamped to 0 to 100", () => {
    const markup = html(
      createElement(Meter, { value: 0.534, threshold: 0.8, label: "Lexical scoping mastery" }),
    );
    expect(markup).toContain('role="meter"');
    expect(markup).toContain('aria-valuenow="53"');
    expect(markup).toContain('aria-valuetext="53%, needs 80%"');
    expect(markup).toContain("left:80%");
    expect(html(createElement(Meter, { value: 1.4, label: "x" }))).toContain('aria-valuenow="100"');
    expect(html(createElement(Meter, { value: 0.3, label: "x" }))).not.toContain("left:");
  });
});

describe("StepCard", () => {
  it("gives a doable step exactly one action and a later step none", () => {
    const now = html(
      createElement(StepCard, {
        index: 1,
        title: "Review 6 concepts",
        detail: "About 9 minutes.",
        action: { href: "/review", label: "Start" },
      }),
    );
    expect(now.match(/<a /g)?.length).toBe(1);
    expect(now).toContain('href="/review"');
    expect(text(now)).toContain("Step 1: Review 6 concepts");

    const later = html(
      createElement(StepCard, {
        index: 3,
        title: "Tomorrow: answer Lexical scoping again",
        emphasis: "later",
        action: { href: "/x", label: "Ignored" },
      }),
    );
    expect(later).not.toContain("<a ");
    expect(later).toContain("border-dashed");
  });
});

describe("LockedCard and FocusBar", () => {
  it("says why something is locked", () => {
    const markup = html(
      createElement(LockedCard, {
        title: "Assessment",
        reason: "Opens when all 3 concepts are ready.",
      }),
    );
    expect(text(markup)).toContain("Assessment, locked");
    expect(text(markup)).toContain("Opens when all 3 concepts are ready.");
  });

  it("shows Exit, one segment per question and the position", () => {
    const markup = html(
      createElement(FocusBar, {
        exit: { href: "/", label: "Exit review" },
        segments: ["done", "done", "current", "todo", "todo", "todo"],
      }),
    );
    expect(markup).toContain('href="/"');
    expect(text(markup)).toContain("Exit review");
    expect(text(markup)).toContain("3 of 6");
    expect(markup).toContain('aria-valuetext="2 of 6 done"');
    expect(markup.match(/h-2 flex-1/g)?.length).toBe(6);
    expect(text(markup)).not.toMatch(DASHES);
  });
});
