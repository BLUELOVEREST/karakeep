// @vitest-environment jsdom
import React from "react";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { VideoSummarySegmentCoverage } from "@karakeep/shared/types/videoSummary";
import VideoSummaryArea from "./VideoSummaryArea";

const state = vi.hoisted(() => ({
  mutate: vi.fn(),
  pending: false,
  error: undefined as string | undefined,
  result: undefined as
    | {
        summary: string;
        prompt: string;
        frameCount: number;
        audioSeconds: number | null;
        coverage?: VideoSummarySegmentCoverage[];
      }
    | undefined,
}));
vi.mock("@/lib/i18n/client", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock("@karakeep/shared-react/hooks/videoSummary", () => ({
  useVideoSummary: () => ({
    query: { data: { result: state.result, error: state.error } },
    start: { mutate: state.mutate, isPending: state.pending },
  }),
}));
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  state.result = undefined;
  state.pending = false;
  state.error = undefined;
});

it.each([
  {
    visual: "video" as const,
    visualCoverageLabel: "video_summary.full_visual_coverage",
    absentLabel: "video_summary.missing_video",
  },
  {
    visual: null,
    visualCoverageLabel: "video_summary.missing_video",
    absentLabel: "video_summary.full_visual_coverage",
  },
])(
  "shows a generated summary separately from $visualCoverageLabel",
  ({ visual, visualCoverageLabel, absentLabel }) => {
    vi.stubGlobal("React", React);
    state.result = {
      summary: "## Saved summary",
      prompt: "",
      frameCount: 0,
      audioSeconds: null,
      coverage: [
        { start: 0, end: 30, visual: "video", audio: "missing" },
        { start: 30, end: 49.734, visual, audio: "missing" },
      ],
    };
    render(<VideoSummaryArea bookmarkId="video" />);
    const entry = screen.getByRole("button", { name: "video_summary.title" });
    expect(within(entry).getByText("video_summary.ready")).toBeTruthy();
    expect(screen.queryByText("video_summary.missing_audio")).toBeNull();
    fireEvent.click(entry);
    const dialog = within(screen.getByRole("dialog"));
    expect(dialog.getByText("video_summary.ready")).toBeTruthy();
    expect(dialog.getByText(visualCoverageLabel)).toBeTruthy();
    expect(dialog.queryByText(absentLabel)).toBeNull();
    expect(dialog.getByText("video_summary.missing_audio")).toBeTruthy();
    expect(dialog.getByRole("heading", { name: "Saved summary" })).toBeTruthy();
  },
);

it("keeps the complete saved result readable while regeneration is pending", () => {
  vi.stubGlobal("React", React);
  state.pending = true;
  state.result = {
    summary: "## First section\n\nParagraph.\n\n## Final section",
    prompt: "",
    frameCount: 0,
    audioSeconds: null,
  };
  render(<VideoSummaryArea bookmarkId="video" />);
  fireEvent.click(screen.getByRole("button", { name: "video_summary.title" }));
  const dialog = within(screen.getByRole("dialog"));
  expect(dialog.getByRole("heading", { name: "Final section" })).toBeTruthy();
  expect(dialog.getByRole("status").textContent).toBe(
    "video_summary.pending_with_result",
  );
  expect(
    (
      dialog.getByRole("button", {
        name: "video_summary.regenerate",
      }) as HTMLButtonElement
    ).disabled,
  ).toBe(true);
});

it("has one entry and only starts the first summary after confirmation", () => {
  vi.stubGlobal("React", React);
  render(<VideoSummaryArea bookmarkId="video" />);
  expect(screen.getAllByRole("button")).toHaveLength(1);
  fireEvent.click(screen.getByRole("button", { name: "video_summary.title" }));
  expect(state.mutate).not.toHaveBeenCalled();
  const dialog = within(screen.getByRole("dialog"));
  expect(dialog.queryByRole("textbox")).toBeNull();
  fireEvent.click(dialog.getByRole("button", { name: "video_summary.start" }));
  expect(state.mutate).toHaveBeenCalledWith({
    bookmarkId: "video",
    prompt: "",
  });
});

it("shows a regeneration error without hiding the saved summary", () => {
  vi.stubGlobal("React", React);
  state.error = "Generation failed";
  state.result = {
    summary: "## Saved summary",
    prompt: "",
    frameCount: 0,
    audioSeconds: null,
  };
  render(<VideoSummaryArea bookmarkId="video" />);
  fireEvent.click(screen.getByRole("button", { name: "video_summary.title" }));
  const dialog = within(screen.getByRole("dialog"));
  expect(dialog.getByRole("alert").textContent).toBe(state.error);
  expect(dialog.getByRole("heading", { name: "Saved summary" })).toBeTruthy();
  expect(state.mutate).not.toHaveBeenCalled();
});

it("renders the saved Markdown and runs again with an edited prompt", () => {
  vi.stubGlobal("React", React);
  state.result = {
    summary:
      "## Overview\n\n- **Key detail**\n\n![external](https://example.com/image)",
    prompt: "Previous instructions",
    frameCount: 0,
    audioSeconds: null,
  };
  render(<VideoSummaryArea bookmarkId="video" />);
  expect(screen.queryByRole("heading", { name: "Overview" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "video_summary.title" }));
  expect(screen.getByRole("dialog")).toBeTruthy();
  expect(screen.getByRole("heading", { name: "Overview" })).toBeTruthy();
  expect(screen.getByRole("listitem").textContent).toBe("Key detail");
  expect(screen.queryByRole("img")).toBeNull();
  fireEvent.click(
    screen.getByRole("button", { name: "video_summary.regenerate" }),
  );
  const editor = screen.getByRole("textbox", { name: "video_summary.prompt" });
  expect((editor as HTMLTextAreaElement).value).toBe("Previous instructions");
  fireEvent.change(editor, { target: { value: "Focus on the last segment" } });
  fireEvent.click(screen.getByRole("button", { name: "actions.cancel" }));
  expect(state.mutate).not.toHaveBeenCalled();
  expect(screen.getByRole("heading", { name: "Overview" })).toBeTruthy();
  fireEvent.click(
    screen.getByRole("button", { name: "video_summary.regenerate" }),
  );
  const nextEditor = screen.getByRole("textbox", {
    name: "video_summary.prompt",
  });
  expect((nextEditor as HTMLTextAreaElement).value).toBe(
    "Previous instructions",
  );
  fireEvent.change(nextEditor, {
    target: { value: "Focus on the last segment" },
  });
  fireEvent.click(
    screen.getByRole("button", { name: "video_summary.confirm_regenerate" }),
  );
  expect(state.mutate).toHaveBeenCalledWith({
    bookmarkId: "video",
    prompt: "Focus on the last segment",
  });
});
