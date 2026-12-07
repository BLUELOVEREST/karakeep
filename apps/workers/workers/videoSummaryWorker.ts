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
import logger from "@karakeep/shared/logger";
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
  combineVideoCoverage,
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
const MiB = 1024 * 1024;
type SummaryAI = NonNullable<ReturnType<typeof getVideoSummaryAI>>;
type Transcription = NonNullable<SummaryAI["transcription"]>;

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

async function extractAudio(
  file: string,
  segment: VideoSegment,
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
    { encoding: "buffer", signal, timeout: 60_000, maxBuffer: 12 * MiB },
  );
  return audio;
}

async function transcribe(
  fetcher: ReturnType<typeof createUserAIFetch>,
  settings: Transcription,
  audio: Buffer,
  signal: AbortSignal,
) {
  const headers = new Headers({ Authorization: `Bearer ${settings.apiKey}` });
  let body: BodyInit;
  if (settings.protocol === "openai") {
    const form = new FormData();
    form.set("model", settings.model);
    form.set(
      "file",
      new Blob([Uint8Array.from(audio)], { type: "audio/mpeg" }),
      "audio.mp3",
    );
    body = form;
  } else {
    headers.set("Content-Type", "application/json");
    body = JSON.stringify({
      model: settings.model,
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
    });
  }
  const response = await fetcher(settings.endpoint, {
    method: "POST",
    headers,
    body,
    signal,
  });
  if (!response.ok) throw sanitizeUserAIError({ status: response.status });
  const payload: unknown = await response.json();
  const text = z.string().trim();
  return settings.protocol === "openai"
    ? z.object({ text }).parse(payload).text
    : z.object({ output: z.object({ text }) }).parse(payload).output.text;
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
  maxBytes: number,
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
        "2200k",
        "-bufsize",
        "1100k",
        "-movflags",
        "+faststart",
        output,
      ],
      { signal, timeout: 60_000, maxBuffer: 64 * 1024 },
    );
    if ((await stat(output)).size > maxBytes) return null;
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

async function transcribeTrack(
  file: string,
  duration: number,
  ai: SummaryAI,
  signal: AbortSignal,
  deadline: number,
  bookmarkId: string,
) {
  const settings = ai.transcription;
  const result: (VideoSegment & { text: string })[] = [];
  if (!settings) return result;
  const fetcher = createUserAIFetch(settings.endpoint, {
    allowedPrivateOrigins: ai.allowedPrivateOrigins,
    timeoutMs: 120_000,
    maxResponseBytes: 512 * 1024,
  });
  const pending = planVideoSegments(duration, settings.maxSeconds);
  let consecutiveFailures = 0;
  for (const segment of pending) {
    signal.throwIfAborted();
    if (Date.now() >= deadline || consecutiveFailures >= 3) break;
    try {
      const audio = await extractAudio(file, segment, signal);
      if (audio.length === 0) throw new Error("Empty audio");
      if (audio.length > settings.maxMiB * MiB) {
        if (segment.end - segment.start < 2)
          throw new Error("Audio limit too small");
        const middle = (segment.start + segment.end) / 2;
        // Put oversized inputs back in time order without sending them.
        pending.splice(
          pending.indexOf(segment) + 1,
          0,
          { start: segment.start, end: middle },
          { start: middle, end: segment.end },
        );
        continue;
      }
      result.push({
        ...segment,
        text: await transcribe(fetcher, settings, audio, signal),
      });
      consecutiveFailures = 0;
    } catch (error) {
      signal.throwIfAborted();
      logger.warn(
        "[VideoSummary] Transcription failed for %s [%s–%s]: %s",
        bookmarkId,
        segment.start.toFixed(2),
        segment.end.toFixed(2),
        sanitizeUserAIError(error).code,
      );
      consecutiveFailures++;
    }
  }
  logger.info(
    "[VideoSummary] Transcribed %d audio piece(s) for %s",
    result.length,
    bookmarkId,
  );
  return result;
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
    const videoBytes = ai.video.maxMiB * MiB;
    // Reserve some room for muxing and variations near the encoder peak rate.
    const videoSeconds = Math.min(
      ai.video.maxSeconds,
      Math.max(1, Math.floor((videoBytes * 8 * 0.85) / 1_100_000)),
    );
    const segments = planVideoSegments(duration, videoSeconds);
    const notes: { start: number; text: string }[] = [];
    const visuals: (VideoSegment &
      Pick<VideoSummarySegmentCoverage, "visual">)[] = [];
    const opts = { abortSignal, schema: null };
    let frameCount = 0;
    let nativeAvailable = ai.tryNativeVideo;
    let latestError = "No video segment could be analyzed.";
    // Leave time to assemble a partial result instead of losing completed segments.
    const processingDeadline = Date.now() + 40 * 60 * 1000;
    const transcripts = hasAudio
      ? await transcribeTrack(
          file,
          duration,
          ai,
          abortSignal,
          Date.now() + 10 * 60 * 1000,
          bookmarkId,
        )
      : [];
    for (const { start, end, text } of transcripts) {
      const label = `[Audio ${start.toFixed(2)}s–${end.toFixed(2)}s]`;
      // Keep long transcripts bounded per synthesis note without discarding their tail.
      const chunks =
        (text || "(No speech recognized)").match(/[\s\S]{1,1000}/gu) ?? [];
      for (const chunk of chunks)
        notes.push({ start, text: `${label}\n${chunk}` });
    }
    let consecutiveFailures = 0;

    for (const segment of segments) {
      abortSignal.throwIfAborted();
      const entry: (typeof visuals)[number] = {
        ...segment,
        visual: null,
      };
      visuals.push(entry);
      if (Date.now() >= processingDeadline || consecutiveFailures >= 3)
        continue;

      const promptFor = (visual: VideoSummarySegmentCoverage["visual"]) =>
        buildVideoSegmentPrompt({
          ...segment,
          language,
          prompt,
          audioHandledSeparately: transcripts.some(
            ({ start, end }) => start < segment.end && end > segment.start,
          ),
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
            videoBytes,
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
        if (response) {
          notes.push({
            start: segment.start,
            text: `[Visuals ${segment.start.toFixed(2)}s–${segment.end.toFixed(2)}s]\n${response.slice(0, 1000)}`,
          });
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

    const coverage = combineVideoCoverage(visuals, transcripts, hasAudio);
    const orderedNotes = notes
      .sort((a, b) => a.start - b.start)
      .map(({ text }) => text);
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
      for (
        let i = 0;
        orderedNotes.length > 8 && i < orderedNotes.length;
        i += 8
      ) {
        const batch = orderedNotes.slice(i, i + 8);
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
            condensed.length ? condensed : orderedNotes,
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
