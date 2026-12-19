import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { chunkPieces } from "@/server/chunking/chunk";
import {
  cuesToPieces,
  formatTime,
  parseStampedTranscript,
  parseTimestamp,
  parseVtt,
} from "@/server/chunking/vtt";

const fixture = readFileSync(path.join(import.meta.dirname, "fixtures/captions.vtt"), "utf8");

describe("parseVtt", () => {
  const cues = parseVtt(fixture);

  it("strips inline timing tags", () => {
    expect(cues[0]!.text).toBe("closures keep a reference to the variables in the");
    expect(cues.every((c) => !c.text.includes("<"))).toBe(true);
  });

  it("removes the rolling repeats and 10 ms flush cues", () => {
    expect(cues).toHaveLength(110);
    const texts = cues.map((c) => c.text);
    expect(new Set(texts.slice(0, 5)).size).toBe(5);
    // No cue repeats the one before it.
    texts.slice(1).forEach((text, i) => expect(text).not.toBe(texts[i]));
  });

  it("handles manual captions without rolling lines", () => {
    const manual =
      "WEBVTT\n\n1\n00:00:01.000 --> 00:00:03.000\nHello &amp; welcome\n\n00:00:03.500 --> 00:00:05.000\nSecond line\n";
    expect(parseVtt(manual).map((c) => c.text)).toEqual(["Hello & welcome", "Second line"]);
  });

  it("parses hour timestamps", () => {
    expect(parseTimestamp("01:02:03.500")).toBe(3723.5);
    expect(formatTime(3723)).toBe("1:02:03");
    expect(formatTime(760)).toBe("12:40");
  });
});

describe("cuesToPieces", () => {
  const pieces = cuesToPieces(parseVtt(fixture));

  it("windows into roughly 2-3 minute pieces with time anchors", () => {
    expect(pieces.length).toBeGreaterThanOrEqual(3);
    expect(pieces[0]!.anchor).toEqual({ kind: "time", label: "t=0:00", value: "0" });
    for (let i = 1; i < pieces.length; i += 1) {
      const gap = Number(pieces[i]!.anchor.value) - Number(pieces[i - 1]!.anchor.value);
      expect(gap).toBeGreaterThanOrEqual(118);
      expect(gap).toBeLessThanOrEqual(190);
    }
  });

  it("breaks at the long pause when the window is old enough", () => {
    // The fixture inserts a 4 s pause before cue 40 (about 120 s in).
    const starts = pieces.map((p) => Number(p.anchor.value));
    expect(starts.some((s) => s >= 120 && s <= 130)).toBe(true);
  });

  it("caps windows by tokens", () => {
    const capped = cuesToPieces(parseVtt(fixture), { maxTokens: 100 });
    expect(capped.length).toBeGreaterThan(pieces.length);
    expect(capped.every((p) => Math.ceil(p.text.length / 4) <= 100 + 20)).toBe(true);
  });

  it("survives the chunker without merging windows", () => {
    const chunks = chunkPieces(pieces, { mergeTarget: 0 });
    expect(chunks).toHaveLength(pieces.length);
  });
});

describe("parseStampedTranscript", () => {
  it("reads timestamped lines", () => {
    const cues = parseStampedTranscript("0:05 hello there\n0:12 second part\n1:30 third part\n");
    expect(cues?.map((c) => c.start)).toEqual([5, 12, 90]);
  });

  it("returns null for plain text", () => {
    expect(parseStampedTranscript("just some words\nand more words\nno stamps")).toBeNull();
  });
});
