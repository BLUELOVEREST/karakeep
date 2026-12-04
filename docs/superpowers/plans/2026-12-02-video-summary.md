# Video Summary Implementation Plan

> **For agentic workers:** Use superpowers:executing-plans to implement and verify each step.

**Goal:** Manually summarize archived videos from Web and Android with an optional prompt.

**Architecture:** An owner-only tRPC API queues work and persists the latest successful result separately from bookmark summaries. A dedicated worker samples local frames, optionally transcribes audio through the user's supported Token Plan endpoint, and passes the inputs to the selected vision-capable model.

**Tech stack:** Drizzle/SQLite, tRPC, existing queues, FFmpeg, the existing personal AI client.

- [x] Add persistent task state and a video-specific model override, falling back to the personal vision model. Verify migration and profile compatibility.
- [x] Implement bounded local extraction and guarded provider calls; test sampling, input provenance, failure, and stale-run handling.
- [x] Add Web and mobile bookmark actions with prompt input, status, and saved result. Add the model picker to personal AI settings.
- [x] Run focused tests, type checks, and a local media smoke test. No deployment or release tags in this change.

## Rollout checks

- Upgrade the server before testing either client. On deployments with an explicit `WORKERS_ENABLED_WORKERS` allowlist, include `videoSummary`.
- In personal AI settings, select a model that accepts multiple image inputs or leave the task model blank to reuse the image model. For audio, a matching official Aliyun Token Plan endpoint and key are required; other providers and failed transcription produce a visibly frames-only result.
- Use one archived video whose main point is audible and one whose main point is visual. Verify both clients show the saved result and input provenance, and confirm a failed run keeps the previous result. No credentials or private sample media go in this repository.

## Full-timeline analysis

- Use consecutive 30-second intervals, merging tails shorter than two seconds. The worker supports archived videos up to 30 minutes and 512 MiB.
- Prefer provider-native MP4 clips over the same OpenAI-compatible connection. If the endpoint rejects that input, use one-second visual samples per interval. Token Plan speech recognition runs separately on each audio interval.
- Persist interval coverage. Label missing audio or visuals as partial, list affected times, and distinguish sampled visuals from native video. Legacy saved summaries retain their original coverage labels.

## Summary reader and player backlog

The Web and Android bookmark details expose one summary entry. Opening it never starts a job. A first run requires Generate; regeneration shows the saved prompt and requires confirmation. The previous result stays readable while a new job runs or after a failure. The player is unchanged in this iteration.

- [ ] Export selected video frames.
- [ ] Add and manage user markers on the playback timeline.
- [ ] Seek the archived player when the reader selects a summary timestamp.
