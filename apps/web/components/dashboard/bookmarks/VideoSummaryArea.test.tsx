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
import VideoSummaryArea from "./VideoSummaryArea";

const state = vi.hoisted(() => ({
  mutate: vi.fn(),
  pending: false,
  result: undefined as
    | {
        summary: string;
        prompt: string;
        frameCount: number;
        audioSeconds: number | null;
      }
    | undefined,
}));
vi.mock("@/lib/i18n/client", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock("@karakeep/shared-react/hooks/videoSummary", () => ({
  useVideoSummary: () => ({
    query: { data: { result: state.result } },
    start: { mutate: state.mutate, isPending: state.pending },
  }),
}));
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  state.result = undefined;
  state.pending = false;
});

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
  fireEvent.click(
    screen.getByRole("button", { name: "video_summary.view_full" }),
  );
  const dialog = within(screen.getByRole("dialog"));
  expect(dialog.getByRole("heading", { name: "Final section" })).toBeTruthy();
  expect(
    (
      dialog.getByRole("button", {
        name: "video_summary.regenerate",
      }) as HTMLButtonElement
    ).disabled,
  ).toBe(true);
});

it("starts a summary directly, without opening the prompt editor", () => {
  vi.stubGlobal("React", React);
  render(<VideoSummaryArea bookmarkId="video" />);
  fireEvent.click(screen.getByRole("button", { name: "video_summary.start" }));
  expect(state.mutate).toHaveBeenCalledWith({
    bookmarkId: "video",
    prompt: "",
  });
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
  fireEvent.click(
    screen.getByRole("button", { name: "video_summary.view_full" }),
  );
  expect(screen.getByRole("dialog")).toBeTruthy();
  expect(screen.getByRole("heading", { name: "Overview" })).toBeTruthy();
  expect(screen.getByRole("listitem").textContent).toBe("Key detail");
  expect(screen.queryByRole("img")).toBeNull();
  fireEvent.click(
    screen.getByRole("button", { name: "video_summary.edit_prompt" }),
  );
  const editor = screen.getByRole("textbox", { name: "video_summary.prompt" });
  expect((editor as HTMLTextAreaElement).value).toBe("Previous instructions");
  fireEvent.change(editor, { target: { value: "Focus on the last segment" } });
  fireEvent.click(
    screen.getByRole("button", { name: "video_summary.regenerate" }),
  );
  expect(state.mutate).toHaveBeenCalledWith({
    bookmarkId: "video",
    prompt: "Focus on the last segment",
  });
});
