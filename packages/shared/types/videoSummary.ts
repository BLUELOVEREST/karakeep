import { z } from "zod";

export const VIDEO_SUMMARY_MAX_BYTES = 512 * 1024 * 1024;
export const VIDEO_SUMMARY_RECOVERY_MS = 60 * 60 * 1000;
export const VIDEO_SUMMARY_MAX_PROMPT = 2000;
export const VIDEO_SUMMARY_OUTPUT_TOKENS = 8192;

export interface VideoSummarySegmentCoverage {
  start: number;
  end: number;
  visual: "video" | "samples" | null;
  audio: "transcribed" | "missing" | "none";
}

export function describeVideoSummaryCoverage(
  segments: VideoSummarySegmentCoverage[],
) {
  const timestamp = (seconds: number) =>
    `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;
  const ranges = (segments: VideoSummarySegmentCoverage[]) => {
    const merged: { start: number; end: number }[] = [];
    for (const segment of segments) {
      const last = merged.at(-1);
      if (last?.end === segment.start) last.end = segment.end;
      else merged.push({ start: segment.start, end: segment.end });
    }
    return merged
      .map(({ start, end }) => `${timestamp(start)}–${timestamp(end)}`)
      .join(", ");
  };
  return {
    timeline: ranges(segments),
    missingVideo: ranges(segments.filter(({ visual }) => !visual)),
    missingAudio: ranges(segments.filter(({ audio }) => audio === "missing")),
    sampledVideo: ranges(segments.filter(({ visual }) => visual === "samples")),
    noAudioTrack: segments.every(({ audio }) => audio === "none"),
  };
}

export const zVideoSummaryPrompt = z
  .string()
  .trim()
  .max(VIDEO_SUMMARY_MAX_PROMPT);
