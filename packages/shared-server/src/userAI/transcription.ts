import { z } from "zod";

import type { VideoPipeline } from "@karakeep/shared/types/userAI";
import { createUserAIFetch } from "@karakeep/shared/userAINetwork";
import { sanitizeUserAIError } from "./errors";

type RequestSettings = NonNullable<VideoPipeline["transcription"]> & {
  apiKey: string;
};

export async function requestTranscription(
  settings: RequestSettings,
  audio: Buffer,
  format: "mp3" | "wav",
  allowedPrivateOrigins: string[],
  signal?: AbortSignal,
) {
  const fetcher = createUserAIFetch(settings.endpoint, {
    allowedPrivateOrigins,
    timeoutMs: 120_000,
    maxResponseBytes: 512 * 1024,
  });
  const mime = format === "mp3" ? "audio/mpeg" : "audio/wav";
  const headers = new Headers({ Authorization: `Bearer ${settings.apiKey}` });
  let body: BodyInit;
  if (settings.protocol === "openai") {
    const form = new FormData();
    form.set("model", settings.model);
    form.set(
      "file",
      new Blob([Uint8Array.from(audio)], { type: mime }),
      `audio.${format}`,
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
                  data: `data:${mime};base64,${audio.toString("base64")}`,
                },
              },
            ],
          },
        ],
      },
      parameters: { format, sample_rate: 16000 },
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

export function transcriptionTestAudio() {
  const samples = 16000;
  const bytes = samples * 2;
  const audio = Buffer.alloc(44 + bytes);
  audio.write("RIFF", 0);
  audio.writeUInt32LE(36 + bytes, 4);
  audio.write("WAVEfmt ", 8);
  audio.writeUInt32LE(16, 16);
  audio.writeUInt16LE(1, 20);
  audio.writeUInt16LE(1, 22);
  audio.writeUInt32LE(samples, 24);
  audio.writeUInt32LE(samples * 2, 28);
  audio.writeUInt16LE(2, 32);
  audio.writeUInt16LE(16, 34);
  audio.write("data", 36);
  audio.writeUInt32LE(bytes, 40);
  return audio;
}
