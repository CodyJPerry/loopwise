import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { LibraryEntry } from "@/server/services/library";

// The components import the real server actions; stub them so no database is touched.
vi.mock("@/server/actions/library", () => ({
  addLibrarySourceAction: vi.fn(),
  updateLibrarySourceAction: vi.fn(),
  reviewLibrarySourceAction: vi.fn(),
  archiveLibrarySourceAction: vi.fn(),
  importStarterPackAction: vi.fn(),
  addLibrarySourcesToTopicAction: vi.fn(),
  saveSourceToLibraryAction: vi.fn(),
  startTopicFromLibraryAction: vi.fn(),
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }),
}));

const { EntryCard } = await import("@/components/library/entry-card");
const { ReviewList } = await import("@/components/library/review-list");
const { StarterPacks } = await import("@/components/library/starter-packs");
const { KindTag, SubjectChips } = await import("@/components/library/subject-chips");
import {
  KIND_LABEL,
  originLabel,
  previewSubjects,
  sharedSubject,
  subjectsMessage,
  suggestedTopicTitle,
  usedInLabel,
} from "@/lib/library-view";

const DASHES = new RegExp(`[${String.fromCharCode(0x2013, 0x2014)}]`);
const text = (markup: string) => markup.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

const ENTRY: LibraryEntry = {
  id: "e1",
  url: "https://javascript.info/",
  title: "The Modern JavaScript Tutorial",
  kind: "article",
  domain: "javascript.info",
  subjects: ["javascript", "web-apis"],
  note: "Clear chapters with exercises.",
  status: "approved",
  origin: "owner",
  usedInTopics: 2,
  createdAt: new Date("2026-12-10T12:00:00Z"),
  reviewedAt: new Date("2026-12-10T12:00:00Z"),
};

describe("library display rules", () => {
  it("names kinds and usage in words", () => {
    expect(KIND_LABEL).toEqual({ article: "Article", youtube: "Video", pdf: "PDF" });
    expect(usedInLabel(0)).toBe("Not used yet");
    expect(usedInLabel(1)).toBe("Used in 1 topic");
    expect(usedInLabel(3)).toBe("Used in 3 topics");
    expect(originLabel("starter_pack")).toBe("From a starter pack");
    expect(originLabel("owner")).toBe("Added by you");
  });

  it("finds the subject every selected entry shares, in the first entry's order", () => {
    expect(sharedSubject([])).toBeNull();
    expect(sharedSubject([{ subjects: ["a", "b"] }, { subjects: ["b", "a"] }])).toBe("a");
    expect(sharedSubject([{ subjects: ["a"] }, { subjects: ["b"] }])).toBeNull();
  });

  it("suggests a topic title from the shared subject or the only entry", () => {
    const show = (s: string) => s.replace(/-/g, " ");
    expect(suggestedTopicTitle([{ title: "Eloquent JavaScript", subjects: [] }], show)).toBe(
      "Eloquent JavaScript",
    );
    expect(
      suggestedTopicTitle(
        [
          { title: "A", subjects: ["web-apis"] },
          { title: "B", subjects: ["web-apis", "javascript"] },
        ],
        show,
      ),
    ).toBe("Web apis");
    expect(
      suggestedTopicTitle(
        [
          { title: "A", subjects: ["x"] },
          { title: "B", subjects: [] },
        ],
        show,
      ),
    ).toBe("");
  });

  it("previews comma-separated subjects as tags, deduplicated and capped", () => {
    expect(previewSubjects(" JavaScript, Web  APIs,,javascript ")).toEqual([
      "javascript",
      "web-apis",
    ]);
    expect(previewSubjects("a,b,c,d,e,f,g,h,i,j")).toHaveLength(8);
    expect(previewSubjects("")).toEqual([]);
  });
});

describe("subjectsMessage", () => {
  it("moves the service's subject messages to the Subjects field, and nothing else", () => {
    expect(subjectsMessage({ status: "error", message: "Add at least one subject." })).toBe(
      "Add at least one subject.",
    );
    expect(subjectsMessage({ status: "error", message: "Use at most 8 subjects." })).toBe(
      "Use at most 8 subjects.",
    );
    expect(
      subjectsMessage({ status: "error", message: "x", fieldErrors: { subjects: "Too long." } }),
    ).toBe("Too long.");
    expect(subjectsMessage({ status: "error", message: "That URL is not valid." })).toBeUndefined();
    expect(
      subjectsMessage({ status: "success", message: "Added to the library." }),
    ).toBeUndefined();
  });
});

describe("library components", () => {
  it("shows an entry's site, kind, usage, subjects, note and its actions", () => {
    const markup = renderToStaticMarkup(
      createElement(EntryCard, { entry: ENTRY, selected: false, onToggle: () => {} }),
    );
    const words = text(markup);
    for (const w of [
      "javascript.info",
      "Article",
      "Used in 2 topics",
      "web apis",
      "Clear chapters",
      "Edit",
      "Archive",
    ])
      expect(words).toContain(w);
    expect(words).toContain("Select The Modern JavaScript Tutorial for a new topic");
    expect(markup).toContain('target="_blank"');
    expect(markup).not.toMatch(DASHES);
  });

  it("hides the review card when nothing is proposed, and says Approve and Reject in words", () => {
    expect(renderToStaticMarkup(createElement(ReviewList, { entries: [] }))).toBe("");
    const proposed = { ...ENTRY, status: "proposed" as const, origin: "starter_pack" as const };
    const words = text(renderToStaticMarkup(createElement(ReviewList, { entries: [proposed] })));
    expect(words).toContain("Waiting for your review");
    expect(words).toContain("1 proposed");
    expect(words).toContain("From a starter pack");
    expect(words).toContain("Approve");
    expect(words).toContain("Reject");
  });

  it("shows how much of a starter pack is already in the library", () => {
    const words = text(
      renderToStaticMarkup(
        createElement(StarterPacks, {
          packs: [
            { subject: "javascript", label: "JavaScript", entryCount: 5, alreadyInLibrary: 2 },
          ],
        }),
      ),
    );
    expect(words).toContain("5 sources, 2 already reviewed or in your library");
    expect(words).toContain("Import");
    const done = text(
      renderToStaticMarkup(
        createElement(StarterPacks, {
          packs: [
            { subject: "javascript", label: "JavaScript", entryCount: 5, alreadyInLibrary: 5 },
          ],
        }),
      ),
    );
    expect(done).toContain("All imported");
  });

  it("renders subjects with spaces and kinds with words", () => {
    expect(
      text(renderToStaticMarkup(createElement(SubjectChips, { subjects: ["web-apis"] }))),
    ).toContain("web apis");
    expect(renderToStaticMarkup(createElement(SubjectChips, { subjects: [] }))).toBe("");
    expect(text(renderToStaticMarkup(createElement(KindTag, { kind: "youtube" })))).toContain(
      "Video",
    );
  });
});
