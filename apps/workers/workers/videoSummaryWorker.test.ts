import { Readable } from "node:stream";
import { beforeEach, expect, it, vi } from "vitest";

import { VideoSummaryWorker } from "./videoSummaryWorker";

const mocks = vi.hoisted(() => ({
  rows: vi.fn(),
  update: vi.fn(),
  runner: vi.fn(),
  infer: vi.fn(),
  inferVideo: vi.fn(),
  inferText: vi.fn(),
  asr: vi.fn(),
  getAI: vi.fn(),
  assetStream: vi.fn(),
  exec: vi.fn(),
}));

vi.mock("node:child_process", () => ({
  execFile: (
    command: string,
    args: string[],
    options: object,
    callback: (error: Error | null, value: { stdout: Buffer | string }) => void,
  ) => {
    queueMicrotask(() =>
      callback(null, { stdout: mocks.exec(command, args, options) }),
    );
  },
}));
vi.mock("@karakeep/db", () => ({
  db: {
    select: () => ({ from: () => ({ where: () => ({ get: mocks.rows }) }) }),
    update: () => ({
      set: (value: unknown) => {
        mocks.update(value);
        return { where: () => ({ run: () => undefined }) };
      },
    }),
  },
}));
vi.mock("@karakeep/shared/queueing", () => ({
  getQueueClient: async () => ({ createRunner: mocks.runner }),
}));
vi.mock("@karakeep/shared/userAINetwork", () => ({
  createUserAIFetch: () => mocks.asr,
}));
vi.mock("@karakeep/shared-server", async () => ({
  requestTranscription: (
    await import("../../../packages/shared-server/src/userAI/transcription")
  ).requestTranscription,
  createAssetReadStream: mocks.assetStream,
  getVideoSummaryAI: mocks.getAI,
  sanitizeUserAIError: () => new Error("Safe model error"),
  VideoSummaryQueue: {},
}));

beforeEach(() => {
  vi.resetAllMocks();
  mocks.rows
    .mockReturnValueOnce({ runId: "current" })
    .mockReturnValueOnce({ size: 20 })
    .mockReturnValueOnce({ interfaceLang: "en" });
  mocks.getAI.mockReturnValue({
    client: {
      inferFromImages: mocks.infer,
      inferFromVideo: mocks.inferVideo,
      inferFromText: mocks.inferText,
    },
    transcription: {
      protocol: "dashscope",
      endpoint: "https://speech.example.com/custom/asr",
      model: "configured-model",
      apiKey: "test-key",
      maxSeconds: 300,
      maxMiB: 8,
    },
    video: { maxSeconds: 30, maxMiB: 6 },
    tryNativeVideo: true,
  });
  mocks.assetStream.mockImplementation(() =>
    Readable.from([Buffer.from("local video")]),
  );
  mocks.exec.mockImplementation((command: string, args: string[]) => {
    if (command === "ffprobe")
      return JSON.stringify({
        format: { duration: "65" },
        streams: [{ codec_type: "audio" }],
      });
    const output = args.at(-1)!;
    if (output.endsWith(".mp4")) writeFileSync(output, "clip");
    else if (output.endsWith(".jpg"))
      writeFileSync(output.replace("%03d", "001"), "jpeg");
    return Buffer.from("only audio");
  });
  mocks.infer.mockResolvedValue({ response: "The important content" });
  mocks.inferVideo.mockResolvedValue({ response: "What happened in the clip" });
  mocks.inferText.mockResolvedValue({ response: "Combined result" });
});

async function run() {
  await VideoSummaryWorker.build();
  await mocks.runner.mock.calls[0][1].run({
    data: {
      bookmarkId: "bookmark",
      assetId: "archive",
      userId: "owner",
      runId: "current",
      prompt: "Find the main point",
    },
    abortSignal: new AbortController().signal,
  });
}

it("sends native video for all segments, including the end, and transcribes the complete audio track", async () => {
  mocks.asr.mockImplementation(async () =>
    Response.json({
      output: { text: "This was said out loud" },
      usage: { duration: 8 },
    }),
  );
  await run();
  const [url, request] = mocks.asr.mock.calls[0];
  expect(url).toBe("https://speech.example.com/custom/asr");
  expect(JSON.parse(request.body).model).toBe("configured-model");
  expect(JSON.parse(request.body).input.messages[0].content[0]).toEqual({
    type: "input_audio",
    input_audio: {
      data: `data:audio/mpeg;base64,${Buffer.from("only audio").toString("base64")}`,
    },
  });
  expect(mocks.asr).toHaveBeenCalledTimes(1);
  expect(
    mocks.exec.mock.calls.find(([, args]) => args.at(-1) === "pipe:1")?.[1],
  ).toContain("65");
  expect(mocks.inferVideo).toHaveBeenCalledTimes(3);
  expect(mocks.inferText).toHaveBeenCalledWith(
    expect.stringContaining("This was said out loud"),
    expect.anything(),
  );
  expect(mocks.update).toHaveBeenCalledWith(
    expect.objectContaining({
      status: "success",
      result: expect.objectContaining({
        audioSeconds: 65,
        frameCount: 0,
        coverage: [
          { start: 0, end: 30, visual: "video", audio: "transcribed" },
          { start: 30, end: 60, visual: "video", audio: "transcribed" },
          { start: 60, end: 65, visual: "video", audio: "transcribed" },
        ],
        prompt: "Find the main point",
      }),
    }),
  );
});

it("falls back to dense frames across all segments if video is not accepted, and labels missing audio", async () => {
  mocks.asr.mockResolvedValue(new Response(null, { status: 403 }));
  mocks.inferVideo.mockResolvedValue(null);
  await run();
  expect(mocks.inferVideo).toHaveBeenCalledTimes(1);
  expect(mocks.infer).toHaveBeenCalledTimes(3);
  expect(mocks.infer.mock.calls[0][0]).toContain("No audio was transcribed");
  expect(mocks.update).toHaveBeenCalledWith(
    expect.objectContaining({
      status: "success",
      result: expect.objectContaining({
        audioSeconds: null,
        coverage: expect.arrayContaining([
          { start: 60, end: 65, visual: "samples", audio: "missing" },
        ]),
      }),
    }),
  );
});

it("uses the selected multipart protocol and splits audio at its own limit", async () => {
  const ai = mocks.getAI();
  ai.transcription = {
    ...ai.transcription,
    protocol: "openai",
    maxSeconds: 45,
  };
  ai.video.maxSeconds = 25;
  mocks.asr
    .mockResolvedValueOnce(Response.json({ text: "Opening audio" }))
    .mockResolvedValueOnce(new Response(null, { status: 403 }));
  await run();
  expect(mocks.asr).toHaveBeenCalledTimes(2);
  expect(mocks.asr.mock.calls[0][1].body.get("model")).toBe("configured-model");
  expect(mocks.asr.mock.calls[0][1].body.get("file").name).toBe("audio.mp3");
  expect(mocks.inferVideo).toHaveBeenCalledTimes(3);
  expect(mocks.update).toHaveBeenCalledWith(
    expect.objectContaining({
      status: "success",
      result: expect.objectContaining({
        audioSeconds: 45,
        coverage: expect.arrayContaining([
          { start: 25, end: 45, visual: "video", audio: "transcribed" },
          { start: 45, end: 50, visual: "video", audio: "missing" },
        ]),
      }),
    }),
  );
});

it("does not request media or an AI client for a superseded job", async () => {
  mocks.rows.mockReset().mockReturnValue(undefined);
  await run();
  expect(mocks.assetStream).not.toHaveBeenCalled();
  expect(mocks.getAI).not.toHaveBeenCalled();
  expect(mocks.update).not.toHaveBeenCalled();
});
import { writeFileSync } from "node:fs";
