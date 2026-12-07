import { describe, expect, it } from "vitest";
import {
  buildVideoSegmentPrompt,
  planVideoSegments,
} from "./videoSummaryInputs";

describe("full video summary inputs", () => {
  it("covers every second, including a short final tail", () => {
    expect(planVideoSegments(90.25)).toEqual([
      { start: 0, end: 30 },
      { start: 30, end: 60 },
      { start: 60, end: 90 },
      { start: 90, end: 90.25 },
    ]);
    expect(planVideoSegments(0.5)).toEqual([{ start: 0, end: 0.5 }]);
    expect(() => planVideoSegments(Infinity)).toThrow();
    expect(() => planVideoSegments(1801)).toThrow();
  });

  it("labels transcript coverage and prevents claiming missing modalities", () => {
    const base = {
      start: 60,
      end: 90,
      language: "Chinese",
      prompt: "List recommendations",
    };
    expect(buildVideoSegmentPrompt({ ...base, visual: "samples" })).toContain(
      "No audio was transcribed",
    );
    expect(
      buildVideoSegmentPrompt({
        ...base,
        transcript: "A spoken topic",
        visual: null,
      }),
    ).toContain("No visual input");
    expect(
      buildVideoSegmentPrompt({
        ...base,
        transcript: "A spoken topic",
        visual: "video",
      }),
    ).toContain("60");
  });
});
