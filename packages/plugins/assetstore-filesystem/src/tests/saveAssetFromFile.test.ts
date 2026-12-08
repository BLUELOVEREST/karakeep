import { promises as fs } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { LocalFileSystemAssetStore } from "../index";

let scratch: string;
let store: LocalFileSystemAssetStore;
let source: string;
const metadata = { contentType: "video/mp4" };
const bytes = Buffer.alloc(5 * 1024 * 1024, 0x7b);

beforeEach(async () => {
  scratch = await fs.mkdtemp(join(tmpdir(), "karakeep-asset-test-"));
  store = new LocalFileSystemAssetStore(join(scratch, "assets"));
  source = join(scratch, "source.mp4");
  await fs.writeFile(source, bytes);
});

afterEach(async () => {
  vi.restoreAllMocks();
  await fs.rm(scratch, { recursive: true, force: true });
});

it("saves an entire file without relying on copyFile", async () => {
  const copy = vi
    .spyOn(fs, "copyFile")
    .mockRejectedValue(new Error("copy made no progress"));
  await store.saveAssetFromFile({
    userId: "user",
    assetId: "video",
    assetPath: source,
    metadata,
  });
  const result = await store.readAsset({ userId: "user", assetId: "video" });
  expect(result.asset.equals(bytes)).toBe(true);
  expect(result.metadata).toEqual(metadata);
  await expect(fs.stat(source)).rejects.toMatchObject({ code: "ENOENT" });
  expect(copy).not.toHaveBeenCalled();
});

it("keeps the source and removes staged data if publishing the copy fails", async () => {
  vi.spyOn(fs, "rename").mockRejectedValue(new Error("rename failed"));
  await expect(
    store.saveAssetFromFile({
      userId: "user",
      assetId: "video",
      assetPath: source,
      metadata,
    }),
  ).rejects.toThrow("rename failed");
  expect((await fs.readFile(source)).equals(bytes)).toBe(true);
  expect(await fs.readdir(join(scratch, "assets", "user", "video"))).toEqual(
    [],
  );
});
