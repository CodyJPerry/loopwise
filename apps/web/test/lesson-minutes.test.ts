import { describe, expect, it } from "vitest";
import { lessonMinutes, MAX_LESSON_MINUTES, MIN_LESSON_MINUTES } from "@/lib/lesson-minutes";

const words = (n: number) => Array.from({ length: n }, () => "word").join(" ");

describe("lessonMinutes", () => {
  it("floors a short lesson at the minimum and ignores an overstated estimate", () => {
    const m = lessonMinutes({
      estimated_minutes: 6,
      sections: [{ heading: "Intro", body_markdown: words(100) }],
    });
    expect(m).toBe(MIN_LESSON_MINUTES);
  });

  it("rounds prose up at 200 words per minute", () => {
    const m = lessonMinutes({ sections: [{ body_markdown: words(1000) }] });
    expect(m).toBe(5);
    expect(lessonMinutes({ sections: [{ body_markdown: words(1010) }] })).toBe(6);
  });

  it("counts code lines separately from prose words", () => {
    const code = Array.from({ length: 60 }, (_, i) => `let a${i} = ${i};`).join("\n");
    const body = `${words(200)}\n\n\`\`\`js\n${code}\n\`\`\`\n`;
    // 1 min prose + 60 lines * 4 s = 4 min of code, 5 total.
    expect(lessonMinutes({ sections: [{ body_markdown: body }] })).toBe(5);
  });

  it("clamps at the maximum", () => {
    expect(lessonMinutes({ sections: [{ body_markdown: words(20000) }] })).toBe(MAX_LESSON_MINUTES);
  });

  it("falls back to the stored estimate only when there are no sections", () => {
    expect(lessonMinutes({ estimated_minutes: 8, sections: [] })).toBe(8);
    expect(lessonMinutes({ estimated_minutes: 100 })).toBe(MAX_LESSON_MINUTES);
    expect(lessonMinutes({})).toBe(MIN_LESSON_MINUTES);
  });
});
