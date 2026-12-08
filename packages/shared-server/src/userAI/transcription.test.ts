import { expect, it, vi } from "vitest";

import { testTranscriptionConnection } from "./transcription";

const { fetcher } = vi.hoisted(() => ({ fetcher: vi.fn() }));
vi.mock("@karakeep/shared/userAINetwork", () => ({
  createUserAIFetch: () => fetcher,
}));

it("sends an embedded speech MP3 through the actual transcription protocol", async () => {
  fetcher.mockResolvedValueOnce(
    Response.json({ output: { text: "Test speech" } }),
  );
  const endpoint = "https://asr.example/recognize";
  await testTranscriptionConnection(
    {
      endpoint,
      protocol: "dashscope",
      model: "asr",
      apiKey: "test",
      maxSeconds: 300,
      maxMiB: 8,
    },
    [],
  );
  const [url, init] = fetcher.mock.calls[0];
  const body = JSON.parse(init.body);
  expect(url).toBe(endpoint);
  expect(body.parameters.format).toBe("mp3");
  expect(body.input.messages[0].content[0].input_audio.data).toMatch(
    /^data:audio\/mpeg;base64,SUQz/,
  );
});
