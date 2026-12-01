import { and, asc, eq, isNull, lte, or } from "drizzle-orm";

import { db } from "@karakeep/db";
import { bookmarkLinks } from "@karakeep/db/schema";
import {
  COOLAPK_COMMENTS_INTERVAL_MS,
  refreshCoolapkComments,
} from "@karakeep/shared-server";
import serverConfig from "@karakeep/shared/config";
import logger from "@karakeep/shared/logger";

export class CoolapkCommentsWorker {
  private timer?: ReturnType<typeof setInterval>;
  private stopped = true;
  private running = false;

  start() {
    if (!serverConfig.crawler.coolapkResolverEndpoint) return;
    this.stopped = false;
    this.timer = setInterval(() => void this.tick(), 60_000);
    void this.tick();
  }

  stop() {
    this.stopped = true;
    clearInterval(this.timer);
  }

  private async tick() {
    if (this.running || this.stopped) return;
    this.running = true;
    try {
      const attempt = bookmarkLinks.coolapkCommentsAttempt;
      const links = await db
        .select({ id: bookmarkLinks.id, url: bookmarkLinks.url })
        .from(bookmarkLinks)
        .where(
          and(
            eq(bookmarkLinks.coolapkCommentsAuto, true),
            or(
              isNull(attempt),
              lte(attempt, Date.now() - COOLAPK_COMMENTS_INTERVAL_MS),
            ),
          ),
        )
        .orderBy(asc(attempt))
        .limit(5);
      for (const link of links) {
        if (this.stopped) break;
        await refreshCoolapkComments(db, link.id, link.url, "scheduled");
      }
    } catch {
      logger.warn("[coolapk-comments] Scheduled comment refresh failed");
    } finally {
      this.running = false;
    }
  }
}
