import { and, eq, isNull, lte, or } from "drizzle-orm";
import { z } from "zod";

import type { DB } from "@karakeep/db";
import { bookmarkLinks } from "@karakeep/db/schema";
import serverConfig from "@karakeep/shared/config";
import {
  coolapkCommentSchema,
  isCoolapkFeedUrl,
  type CoolapkComment,
} from "@karakeep/shared/types/coolapkComments";

export const COOLAPK_COMMENTS_INTERVAL_MS = 6 * 60 * 60 * 1000;
const MAX_SAVED = 1000;
const REQUEST_TIMEOUT = 25_000;
const responseSchema = z.object({
  success: z.literal(true),
  partial: z.boolean(),
  items: z.array(coolapkCommentSchema).max(300),
});

export function mergeCoolapkComments(
  previous: CoolapkComment[],
  incoming: CoolapkComment[],
) {
  const merged = new Map(previous.map((item) => [item.id, item]));
  for (const item of incoming) merged.set(item.id, item);
  return [...merged.values()];
}

export async function refreshCoolapkComments(
  db: DB,
  bookmarkId: string,
  url: string,
  mode: "initial" | "manual" | "scheduled",
) {
  const endpoint = serverConfig.crawler.coolapkResolverEndpoint;
  if (!endpoint || !isCoolapkFeedUrl(url)) return false;
  const now = Date.now();
  const attempt = bookmarkLinks.coolapkCommentsAttempt;
  const eligible =
    mode === "initial"
      ? isNull(attempt)
      : mode === "scheduled"
        ? and(
            eq(bookmarkLinks.coolapkCommentsAuto, true),
            or(
              isNull(attempt),
              lte(attempt, now - COOLAPK_COMMENTS_INTERVAL_MS),
            ),
          )
        : or(isNull(attempt), lte(attempt, now - REQUEST_TIMEOUT - 1000));
  const claimed = await db
    .update(bookmarkLinks)
    .set({ coolapkCommentsAttempt: now })
    .where(
      and(
        eq(bookmarkLinks.id, bookmarkId),
        eq(bookmarkLinks.url, url),
        eligible,
      ),
    )
    .returning({ items: bookmarkLinks.coolapkComments });
  if (claimed.length === 0) return false;

  const currentClaim = and(
    eq(bookmarkLinks.id, bookmarkId),
    eq(bookmarkLinks.url, url),
    eq(attempt, now),
  );
  let result: z.infer<typeof responseSchema>;
  try {
    const response = await fetch(new URL("/api/coolapk/comments", endpoint), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ url }),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT),
    });
    if (!response.ok) throw new Error("Comments unavailable");
    result = responseSchema.parse(await response.json());
  } catch {
    await db
      .update(bookmarkLinks)
      .set({ coolapkCommentsStatus: "failed" })
      .where(currentClaim);
    return false;
  }
  const items = mergeCoolapkComments(claimed[0].items ?? [], result.items);
  await db
    .update(bookmarkLinks)
    .set({
      coolapkComments: items.slice(0, MAX_SAVED),
      coolapkCommentsUpdated: Date.now(),
      coolapkCommentsStatus:
        result.partial || items.length > MAX_SAVED ? "partial" : "success",
    })
    .where(currentClaim);
  return true;
}
