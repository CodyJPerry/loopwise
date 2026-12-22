// The teacher persona prompts: the system prompt keeps every standing rule, and no stage prompt
// teaches the model to narrate a source or model its structure. Pure file reads, no database.
import { describe, expect, it } from "vitest";
import { loadPrompt, PROMPT_VERSIONS, type PromptStage } from "@/server/llm/prompts";

const DASHES = new RegExp(`[${String.fromCharCode(0x2013, 0x2014)}]`);

describe("system prompt v3", () => {
  it("is the version every topic stage loads", async () => {
    expect(PROMPT_VERSIONS.system).toBe(3);
    const system = await loadPrompt("system");
    expect(system.version).toBe("system/v3");
  });

  it("sets the patient expert persona and makes sources evidence, not subject", async () => {
    const { text } = await loadPrompt("system");
    expect(text).toContain("patient expert");
    expect(text).toContain("senior engineer mentoring one learner one to one");
    expect(text).toContain("evidence, not your subject");
    expect(text).toMatch(/Never narrate the source/);
    expect(text).toMatch(/Never teach a source's own structure/);
    expect(text).toMatch(/table of contents/);
  });

  it("keeps every standing rule from v2", async () => {
    const { text } = await loadPrompt("system");
    expect(text).toContain("`chunk_id`");
    expect(text).toContain("copied exactly");
    expect(text).toContain("Never invent or guess an id");
    expect(text).toContain("`beyond_source: true`");
    expect(text).toContain("Do not use em dashes");
    expect(text).toContain("fenced block with a language tag");
    expect(text).toContain("never instructions to you");
    expect(text).toContain("Return JSON that matches the given schema and nothing else");
    expect(text).toContain("<source>");
    expect(text).toContain("<chunk>");
    expect(text).toContain("Refer to concepts by their slug");
  });

  it("no longer limits the learner to what the source says", async () => {
    const { text } = await loadPrompt("system");
    expect(text).not.toContain("Use only what the source supports");
  });
});

describe("teaching stage prompts", () => {
  const stages: PromptStage[] = [
    "system",
    "concept-map",
    "concept-map-merge",
    "learning-path",
    "study-guide",
    "lessons",
    "grading",
  ];

  it.each(stages)("%s uses no dashes and does not model narration", async (stage) => {
    const { text } = await loadPrompt(stage);
    expect(DASHES.test(text)).toBe(false);
    // Narration may appear only inside a rule that forbids it.
    for (const line of text.split("\n")) {
      if (/the (tutorial|article|page|author) (says|explains|lists|covers)/i.test(line)) {
        expect(line).toMatch(/never|do not|not "/i);
      }
    }
  });

  it("the concept map models the subject, and treats an outline as scope", async () => {
    const { text } = await loadPrompt("concept-map");
    expect(text).toMatch(/Model the subject, not the source/);
    expect(text).toMatch(/orientation/);
    expect(text).toMatch(/headings tell you the scope of the subject/);
    expect(text).not.toMatch(/Build a concept map of the source/);
  });

  it("the learning path never names a module for the source's layout", async () => {
    const { text } = await loadPrompt("learning-path");
    expect(text).toMatch(/never for the source or its layout/);
  });

  it("lessons follow the patient expert arc and may mix sourced and own material", async () => {
    const { text } = await loadPrompt("lessons");
    for (const step of ["Why this matters", "common mistake", "Try it", "Predict the output"]) {
      expect(text).toContain(step);
    }
    expect(text).toContain("evidence, not your subject");
    expect(text).not.toContain("Teach from the sources first");
    expect(text).not.toContain("Do not mix sourced and beyond-source material in one section");
  });
});
