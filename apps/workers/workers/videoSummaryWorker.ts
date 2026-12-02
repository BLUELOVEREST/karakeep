import { execFile } from "node:child_process";
import { createWriteStream } from "node:fs";
import { mkdir, mkdtemp, readFile, readdir, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { promisify } from "node:util";
import { and, eq } from "drizzle-orm";
import { z } from "zod";

import { db } from "@karakeep/db";
import { assets, AssetTypes, users, videoSummaries } from "@karakeep/db/schema";
import {
  createAssetReadStream,
  getVideoSummaryAI,
  sanitizeUserAIError,
  VideoSummaryQueue,
} from "@karakeep/shared-server";
import { resolveInferenceLanguage } from "@karakeep/shared/aiLanguage";
import type { DequeuedJob } from "@karakeep/shared/queueing";
import { getQueueClient } from "@karakeep/shared/queueing";
import {
  VIDEO_SUMMARY_MAX_BYTES,
  VIDEO_SUMMARY_OUTPUT_TOKENS,
} from "@karakeep/shared/types/videoSummary";
import type { VideoSummarySegmentCoverage } from "@karakeep/shared/types/videoSummary";
import { createUserAIFetch } from "@karakeep/shared/userAINetwork";

import {
  buildVideoSegmentPrompt,
  buildVideoSynthesisPrompt,
  MAX_VIDEO_DURATION,
  planVideoSegments,
} from "./videoSummaryInputs";
import type { VideoSegment } from "./videoSummaryInputs";

type JobData = Parameters<typeof VideoSummaryQueue.enqueue>[0];
const exec = promisify(execFile);
const fileInput = [
  "-protocol_whitelist",
  "file",
  "-format_whitelist",
  "mov,matroska,webm,mpegts,avi,flv",
];
const tokenPlanOrigin = "https://token-plan.cn-beijing.maas.aliyuncs.com";
const tokenPlanFetch = createUserAIFetch(tokenPlanOrigin, {
  timeoutMs: 60_000,
  maxResponseBytes: 512 * 1024,
});

function pendingRun(data: JobData) {
  return and(
    eq(videoSummaries.bookmarkId, data.bookmarkId),
    eq(videoSummaries.runId, data.runId),
    eq(videoSummaries.status, "pending"),
  );
}

function fail(data: JobData, error: string) {
  db.update(videoSummaries)
    .set({
      status: "failure",
      error,
      updatedAt: new Date(),
    })
    .where(pendingRun(data))
    .run();
}

async function transcribe(
  file: string,
  segment: VideoSegment,
  key: string,
  signal: AbortSignal,
) {
  const { stdout: audio } = await exec(
    "ffmpeg",
    [
      "-nostdin",
      "-v",
      "error",
      "-threads",
      "1",
      "-ss",
      String(segment.start),
      ...fileInput,
      "-i",
      file,
      "-t",
      String(segment.end - segment.start),
      "-map",
      "0:a:0",
      "-ac",
      "1",
      "-ar",
      "16000",
      "-b:a",
      "32k",
      "-f",
      "mp3",
      "pipe:1",
    ],
    { encoding: "buffer", signal, timeout: 40_000, maxBuffer: 2 * 1024 * 1024 },
  );
  const response = await tokenPlanFetch(
    `${tokenPlanOrigin}/api/v1/services/aigc/multimodal-generation/generation`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${key}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: "qwen-audio-3.0-asr-flash",
        input: {
          messages: [
            {
              role: "user",
              content: [
                {
                  type: "input_audio",
                  input_audio: {
                    data: `data:audio/mpeg;base64,${audio.toString("base64")}`,
                  },
                },
              ],
            },
          ],
        },
        parameters: { format: "mp3", sample_rate: 16000 },
      }),
      signal,
    },
  );
  if (!response.ok) return null;
  const result = z
    .object({
      output: z.object({ text: z.string().trim() }),
    })
    .safeParse(await response.json());
  if (!result.success) return null;
  return result.data.output.text;
}

function segmentInput(file: string, segment: VideoSegment) {
  return [
    "-nostdin",
    "-v",
    "error",
    "-threads",
    "1",
    "-ss",
    String(segment.start),
    ...fileInput,
    "-i",
    file,
    "-t",
    String(segment.end - segment.start),
    "-map",
    "0:V:0",
    "-an",
    "-filter_threads",
    "1",
  ];
}

async function encodeVideoSegment(
  file: string,
  segment: VideoSegment,
  directory: string,
  signal: AbortSignal,
) {
  const output = join(directory, "clip.mp4");
  try {
    await exec(
      "ffmpeg",
      [
        ...segmentInput(file, segment),
        "-vf",
        "scale=640:640:force_original_aspect_ratio=decrease:force_divisible_by=2",
        "-threads",
        "1",
        "-c:v",
        "libx264",
        "-preset",
        "ultrafast",
        "-pix_fmt",
        "yuv420p",
        "-b:v",
        "800k",
        "-maxrate",
        "1100k",
        "-bufsize",
        "1100k",
        "-movflags",
        "+faststart",
        output,
      ],
      { signal, timeout: 60_000, maxBuffer: 64 * 1024 },
    );
    if ((await stat(output)).size > 6 * 1024 * 1024) return null;
    return (await readFile(output)).toString("base64");
  } finally {
    await rm(output, { force: true });
  }
}

async function sampleVideoSegment(
  file: string,
  segment: VideoSegment,
  directory: string,
  signal: AbortSignal,
) {
  const framesDir = join(directory, `frames-${segment.start}`);
  await mkdir(framesDir);
  try {
    await exec(
      "ffmpeg",
      [
        ...segmentInput(file, segment),
        "-vf",
        "fps=1:start_time=0:round=up,scale=512:512:force_original_aspect_ratio=decrease",
        "-threads",
        "1",
        "-frames:v",
        String(Math.ceil(segment.end - segment.start)),
        "-c:v",
        "mjpeg",
        "-q:v",
        "5",
        join(framesDir, "%03d.jpg"),
      ],
      { signal, timeout: 60_000, maxBuffer: 64 * 1024 },
    );
    const names = (await readdir(framesDir))
      .filter((name) => /^\d{3}\.jpg$/.test(name))
      .sort();
    return await Promise.all(
      names.map(async (name) => ({
        contentType: "image/jpeg",
        image: (await readFile(join(framesDir, name))).toString("base64"),
      })),
    );
  } finally {
    await rm(framesDir, { recursive: true, force: true });
  }
}

async function run({ data, abortSignal }: DequeuedJob<JobData>) {
  if (
    !db
      .select({ runId: videoSummaries.runId })
      .from(videoSummaries)
      .where(pendingRun(data))
      .get()
  )
    return;

  const { assetId, bookmarkId, userId, prompt } = data;
  const asset = db
    .select({ size: assets.size })
    .from(assets)
    .where(
      and(
        eq(assets.id, assetId),
        eq(assets.bookmarkId, bookmarkId),
        eq(assets.userId, userId),
        eq(assets.assetType, AssetTypes.LINK_VIDEO),
      ),
    )
    .get();
  if (!asset || asset.size > VIDEO_SUMMARY_MAX_BYTES) {
    fail(data, "The archived video is missing or exceeds the 512 MiB limit.");
    return;
  }
  const user = db
    .select({
      inferredTagLang: users.inferredTagLang,
      interfaceLang: users.interfaceLang,
    })
    .from(users)
    .where(eq(users.id, userId))
    .get();

  let ai: ReturnType<typeof getVideoSummaryAI>;
  try {
    ai = getVideoSummaryAI(db, userId);
  } catch (error) {
    fail(data, sanitizeUserAIError(error).message);
    return;
  }
  if (!ai) {
    fail(data, "Set a vision-capable model in your personal AI settings.");
    return;
  }

  const directory = await mkdtemp(join(tmpdir(), "karakeep-video-summary-"));
  const file = join(directory, "video");
  try {
    let duration: number;
    let hasAudio: boolean;
    try {
      let total = 0;
      await pipeline(
        await createAssetReadStream({ userId, assetId }),
        new Transform({
          transform(chunk: Buffer, _encoding, callback) {
            total += chunk.length;
            if (total > VIDEO_SUMMARY_MAX_BYTES)
              callback(new Error("Video exceeds size limit"));
            else callback(null, chunk);
          },
        }),
        createWriteStream(file, { flags: "wx" }),
        { signal: abortSignal },
      );
      const { stdout } = await exec(
        "ffprobe",
        [
          "-v",
          "error",
          ...fileInput,
          "-show_entries",
          "format=duration:stream=codec_type",
          "-of",
          "json",
          file,
        ],
        { signal: abortSignal, timeout: 15_000, maxBuffer: 64 * 1024 },
      );
      const metadata = z
        .object({
          format: z.object({ duration: z.coerce.number().finite().positive() }),
          streams: z.array(z.object({ codec_type: z.string() })),
        })
        .parse(JSON.parse(stdout));
      duration = metadata.format.duration;
      hasAudio = metadata.streams.some(
        (stream) => stream.codec_type === "audio",
      );
    } catch {
      abortSignal.throwIfAborted();
      fail(data, "Could not open the archived video.");
      return;
    }

    if (duration > MAX_VIDEO_DURATION) {
      fail(data, "Full analysis currently supports videos up to 30 minutes.");
      return;
    }

    const language = resolveInferenceLanguage(
      user?.inferredTagLang,
      user?.interfaceLang,
    );
    const segments = planVideoSegments(duration);
    const notes: string[] = [];
    const coverage: VideoSummarySegmentCoverage[] = [];
    const opts = { abortSignal, schema: null };
    let frameCount = 0;
    let nativeAvailable = ai.tryNativeVideo;
    let latestError = "No video segment could be analyzed.";
    // Leave time to assemble a partial result instead of losing completed segments.
    const processingDeadline = Date.now() + 40 * 60 * 1000;
    let consecutiveFailures = 0;

    for (const segment of segments) {
      abortSignal.throwIfAborted();
      const entry: VideoSummarySegmentCoverage = {
        ...segment,
        visual: null,
        audio: hasAudio ? "missing" : "none",
      };
      coverage.push(entry);
      if (Date.now() >= processingDeadline || consecutiveFailures >= 3)
        continue;

      const transcript =
        hasAudio && ai.tokenPlanKey
          ? await transcribe(file, segment, ai.tokenPlanKey, abortSignal).catch(
              () => null,
            )
          : null;
      abortSignal.throwIfAborted();
      const promptFor = (visual: VideoSummarySegmentCoverage["visual"]) =>
        buildVideoSegmentPrompt({
          ...segment,
          language,
          prompt,
          transcript: transcript ?? undefined,
          visual,
        });
      try {
        let response: string | undefined;
        if (nativeAvailable && segment.end - segment.start >= 2) {
          const video = await encodeVideoSegment(
            file,
            segment,
            directory,
            abortSignal,
          ).catch(() => null);
          abortSignal.throwIfAborted();
          if (video) {
            const result = await ai.client.inferFromVideo(
              promptFor("video"),
              video,
              abortSignal,
            );
            if (result) {
              response = result.response;
              entry.visual = "video";
            } else {
              nativeAvailable = false;
            }
          }
        }
        if (!response) {
          const frames = await sampleVideoSegment(
            file,
            segment,
            directory,
            abortSignal,
          ).catch(() => []);
          abortSignal.throwIfAborted();
          if (frames.length) {
            response = (
              await ai.client.inferFromImages(
                promptFor("samples"),
                frames,
                opts,
              )
            ).response;
            entry.visual = "samples";
            frameCount += frames.length;
          }
        }
        if (!response && transcript !== null)
          response = (await ai.client.inferFromText(promptFor(null), opts))
            .response;
        if (response) {
          if (transcript !== null) entry.audio = "transcribed";
          notes.push(
            `[${segment.start.toFixed(2)}s–${segment.end.toFixed(2)}s]\n${response.slice(0, 1000)}`,
          );
          consecutiveFailures = 0;
        } else {
          consecutiveFailures++;
        }
      } catch (error) {
        abortSignal.throwIfAborted();
        latestError = sanitizeUserAIError(error).message;
        consecutiveFailures++;
      }
    }

    if (!notes.length) {
      fail(data, latestError);
      return;
    }

    const partial = coverage.some(
      ({ visual, audio }) => !visual || audio === "missing",
    );
    const audioSeconds = coverage.reduce(
      (total, entry) =>
        total + (entry.audio === "transcribed" ? entry.end - entry.start : 0),
      0,
    );
    try {
      // Bound synthesis prompts even for accounts configured with smaller models.
      const condensed: string[] = [];
      for (let i = 0; notes.length > 8 && i < notes.length; i += 8) {
        const batch = notes.slice(i, i + 8);
        const result = await ai.client.inferFromText(
          buildVideoSynthesisPrompt(language, prompt, batch, partial),
          opts,
        );
        condensed.push(result.response.slice(0, 1000));
      }
      const summary = (
        await ai.client.inferFromText(
          buildVideoSynthesisPrompt(
            language,
            prompt,
            condensed.length ? condensed : notes,
            partial,
          ),
          { ...opts, maxOutputTokens: VIDEO_SUMMARY_OUTPUT_TOKENS },
        )
      ).response;
      abortSignal.throwIfAborted();
      db.update(videoSummaries)
        .set({
          status: "success",
          updatedAt: new Date(),
          result: {
            summary,
            prompt,
            frameCount,
            audioSeconds: audioSeconds || null,
            durationSeconds: duration,
            coverage,
          },
        })
        .where(pendingRun(data))
        .run();
    } catch (error) {
      abortSignal.throwIfAborted();
      fail(data, sanitizeUserAIError(error).message);
    }
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

export class VideoSummaryWorker {
  static async build() {
    return (await getQueueClient())!.createRunner<JobData>(
      VideoSummaryQueue,
      {
        run,
        onError: async (job) => {
          if (job.data && job.numRetriesLeft === 0)
            fail(job.data, "Video analysis did not finish. Try again.");
        },
      },
      { concurrency: 1, pollIntervalMs: 1000, timeoutSecs: 58 * 60 },
    );
  }
}
