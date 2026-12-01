import Database from "better-sqlite3";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { afterEach, expect, test, vi } from "vitest";

import * as schema from "@karakeep/db/schema";

import {
  COOLAPK_COMMENTS_INTERVAL_MS,
  mergeCoolapkComments,
  refreshCoolapkComments,
} from "./coolapkComments";

vi.mock("@karakeep/shared/config", () => ({
  default: {
    crawler: {
      coolapkResolverEndpoint: "http://resolver.test/api/coolapk/feed",
    },
  },
}));

afterEach(() => vi.unstubAllGlobals());

test("refresh updates existing IDs and retains absent comments", () => {
  const first = {
    id: "1",
    author: "a",
    parentId: null,
    message: "old",
    links: [],
  };
  const second = { ...first, id: "2", parentId: "1" };
  expect(
    mergeCoolapkComments([first, second], [{ ...first, message: "edited" }]),
  ).toEqual([{ ...first, message: "edited" }, second]);
});

test("scheduled snapshots are opt-in, claim once, and preserve data on failure", async () => {
  const sqlite = new Database(":memory:");
  try {
    sqlite.exec(`
      CREATE TABLE bookmarkLinks (
        id TEXT PRIMARY KEY, url TEXT, coolapkComments TEXT,
        coolapkCommentsAuto INTEGER DEFAULT 0, coolapkCommentsAttempt INTEGER,
        coolapkCommentsUpdated INTEGER, coolapkCommentsStatus TEXT
      );
      INSERT INTO bookmarkLinks (id, url) VALUES ('b', 'https://www.coolapk.com/feed/42');
    `);
    const db = drizzle(sqlite, { schema });
    const url = "https://www.coolapk.com/feed/42";
    const first = {
      id: "1",
      author: "a",
      parentId: null,
      message: "post",
      links: ["https://example.com/"],
    };
    const mocked = vi
      .fn()
      .mockResolvedValueOnce(
        Response.json({
          success: true,
          partial: true,
          items: [first],
        }),
      )
      .mockResolvedValueOnce(Response.json({ success: false }));
    vi.stubGlobal("fetch", mocked);
    expect(await refreshCoolapkComments(db, "b", url, "scheduled")).toBe(false);
    expect(mocked).not.toHaveBeenCalled();
    expect(await refreshCoolapkComments(db, "b", url, "initial")).toBe(true);
    expect(await refreshCoolapkComments(db, "b", url, "initial")).toBe(false);
    const read = () =>
      db
        .select({
          items: schema.bookmarkLinks.coolapkComments,
          status: schema.bookmarkLinks.coolapkCommentsStatus,
        })
        .from(schema.bookmarkLinks)
        .get();
    expect(read()).toEqual({ items: [first], status: "partial" });
    await db
      .update(schema.bookmarkLinks)
      .set({
        coolapkCommentsAuto: true,
        coolapkCommentsAttempt: Date.now() - COOLAPK_COMMENTS_INTERVAL_MS - 1,
      })
      .where(eq(schema.bookmarkLinks.id, "b"));
    await Promise.all([
      refreshCoolapkComments(db, "b", url, "scheduled"),
      refreshCoolapkComments(db, "b", url, "scheduled"),
    ]);
    expect(mocked).toHaveBeenCalledTimes(2);
    expect(read()).toEqual({ items: [first], status: "failed" });
  } finally {
    sqlite.close();
  }
});
