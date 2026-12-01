import fs from "fs";
import path from "path";
import { eq } from "drizzle-orm";
import { updateAsset } from "../../workerUtils";

import { db } from "@karakeep/db";
import { assets, AssetTypes, bookmarkLinks } from "@karakeep/db/schema";
import { QuotaService } from "@karakeep/shared-server";
import {
  ASSET_TYPES,
  IMAGE_ASSET_TYPES,
  VIDEO_ASSET_TYPES,
  newAssetId,
  saveAsset,
  silentDeleteAsset,
} from "@karakeep/shared-server";
import serverConfig from "@karakeep/shared/config";
import logger from "@karakeep/shared/logger";
import { getAssetUrl } from "@karakeep/shared/utils/assetUtils";

import {
  archiveWebpage,
  downloadAndStoreImage,
  storeHtmlContent,
} from "../utils/resolverAssetStorage";
import type { StructuredCrawlError } from "../utils/crawlError";
import { replaceArchivedAssetUrls } from "./mediaArchive";
import type { RunProxyConfig } from "../../network";
import type { ResolvedLinkAsset, ResolvedLinkContent } from "./types";

export interface PersistResolvedLinkContentArgs {
  bookmarkId: string;
  userId: string;
  jobId: string;
  sourceUrl: string;
  content: ResolvedLinkContent;
  oldContentAssetId?: string;
  oldImageAssetId?: string;
  oldVideoAssetId?: string;
  oldFullPageArchiveAssetId?: string;
  abortSignal: AbortSignal;
  runProxy: RunProxyConfig;
}

function parseDate(value: Date | string | null | undefined): Date | null {
  if (!value) {
    return null;
  }
  if (value instanceof Date) {
    return value;
  }
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function normalizeImageContentType(contentType: string | null | undefined) {
  return contentType && IMAGE_ASSET_TYPES.has(contentType)
    ? contentType
    : ASSET_TYPES.IMAGE_JPEG;
}

function normalizeVideoContentType(contentType: string | null | undefined) {
  return contentType && VIDEO_ASSET_TYPES.has(contentType)
    ? contentType
    : ASSET_TYPES.VIDEO_MP4;
}

function normalizeResolvedAssetContentType(asset: ResolvedLinkAsset) {
  if (asset.kind === "video") {
    return normalizeVideoContentType(asset.mimeType);
  }
  if (asset.kind === "file") {
    return asset.mimeType === ASSET_TYPES.APPLICATION_JSON
      ? ASSET_TYPES.APPLICATION_JSON
      : ASSET_TYPES.APPLICATION_ZIP;
  }
  return normalizeImageContentType(asset.mimeType);
}

function absolutizeLocalAssetUrls(htmlContent: string) {
  return htmlContent.replace(
    /\b(src|href)=(["'])(\/api\/assets\/[^"']+)\2/g,
    (_match, attr: string, quote: string, assetUrl: string) =>
      `${attr}=${quote}${new URL(assetUrl, serverConfig.publicUrl).toString()}${quote}`,
  );
}

function wrapResolvedArchiveHtml(htmlContent: string) {
  if (/<html[\s>]/i.test(htmlContent)) {
    return htmlContent;
  }

  const style =
    'html{box-sizing:border-box}*,*:before,*:after{box-sizing:inherit}body{margin:0;padding:32px 18px;background:#fff;color:#111;font:16px/1.75 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}article{max-width:760px;margin:0 auto}img,video{display:block;max-width:100%;height:auto;margin:16px auto}figure{margin:24px 0}figcaption{margin-top:8px;color:#666;font-size:14px;text-align:center}pre,code{white-space:pre-wrap;word-break:break-word}a{color:#0969da}';
  return `<!doctype html><html><head><meta charset="utf-8"><style>${style}</style></head><body>${htmlContent}</body></html>`;
}

function elapsedMs(startedAt: number) {
  return Date.now() - startedAt;
}

async function importLocalResolvedAsset(
  asset: ResolvedLinkAsset,
  userId: string,
  jobId: string,
) {
  const startedAt = Date.now();
  const sourcePath = asset.path;
  if (!sourcePath) {
    return null;
  }

  const assetId = newAssetId();
  const contentType = normalizeResolvedAssetContentType(asset);
  const statsStartedAt = Date.now();
  const stats = await fs.promises.stat(sourcePath);
  logger.info(
    `[ResolverPersist][${jobId}] Stat local ${asset.kind} asset "${asset.fileName ?? path.basename(sourcePath)}" (${stats.size} bytes) in ${elapsedMs(statsStartedAt)}ms`,
  );

  const readStartedAt = Date.now();
  const fileBuffer = await fs.promises.readFile(sourcePath);
  logger.info(
    `[ResolverPersist][${jobId}] Read local ${asset.kind} asset "${asset.fileName ?? path.basename(sourcePath)}" (${fileBuffer.byteLength} bytes) in ${elapsedMs(readStartedAt)}ms`,
  );

  const quotaApproved = await QuotaService.checkStorageQuota(
    db,
    userId,
    stats.size,
  );

  const saveStartedAt = Date.now();
  await saveAsset({
    userId,
    assetId,
    asset: fileBuffer,
    metadata: { contentType, fileName: asset.fileName ?? undefined },
    quotaApproved,
  });
  logger.info(
    `[ResolverPersist][${jobId}] Saved local ${asset.kind} asset "${asset.fileName ?? path.basename(sourcePath)}" to asset store in ${elapsedMs(saveStartedAt)}ms`,
  );

  await fs.promises.rm(sourcePath, { force: true });
  logger.info(
    `[ResolverPersist][${jobId}] Imported local ${asset.kind} asset "${asset.fileName ?? path.basename(sourcePath)}" (${stats.size} bytes) in ${elapsedMs(startedAt)}ms`,
  );
  return {
    assetId,
    contentType,
    size: stats.size,
    dataUrl: `data:${contentType};base64,${fileBuffer.toString("base64")}`,
  };
}

async function archiveResolvedAssets(args: {
  assets: ResolvedLinkAsset[] | undefined;
  userId: string;
  bookmarkId: string;
  jobId: string;
  abortSignal: AbortSignal;
  runProxy: RunProxyConfig;
}) {
  const mediaAssets =
    args.assets?.filter(
      (asset) =>
        (asset.kind === "image" ||
          asset.kind === "video" ||
          asset.kind === "file") &&
        ((asset.url && asset.url.startsWith("http")) || asset.path),
    ) ?? [];

  const archivedAssets: {
    originalUrl?: string;
    assetUrl: string;
    dbAsset: typeof assets.$inferInsert;
    role: ResolvedLinkAsset["role"];
    dataUrl?: string;
  }[] = [];

  for (const asset of mediaAssets) {
    args.abortSignal.throwIfAborted();
    const assetStartedAt = Date.now();
    const imported = asset.path
      ? await importLocalResolvedAsset(asset, args.userId, args.jobId)
      : asset.kind === "image"
        ? await downloadAndStoreImage(
            asset.url!,
            args.userId,
            args.jobId,
            args.abortSignal,
            args.runProxy,
          )
        : null;
    if (!imported) {
      logger.warn(
        `[ResolverPersist][${args.jobId}] Skipped ${asset.kind} asset ${asset.originalUrl ?? asset.url ?? asset.path ?? "<unknown>"} after ${elapsedMs(assetStartedAt)}ms`,
      );
      continue;
    }

    const originalUrl = asset.originalUrl ?? asset.url;

    archivedAssets.push({
      originalUrl: originalUrl ?? undefined,
      assetUrl: getAssetUrl(imported.assetId),
      role: asset.role,
      dataUrl: "dataUrl" in imported ? imported.dataUrl : undefined,
      dbAsset: {
        id: imported.assetId,
        bookmarkId: args.bookmarkId,
        userId: args.userId,
        assetType:
          asset.kind === "image" && asset.role === "cover"
            ? AssetTypes.LINK_BANNER_IMAGE
            : asset.kind === "video" && asset.role === "content"
              ? AssetTypes.LINK_VIDEO
              : AssetTypes.BOOKMARK_ASSET,
        contentType: imported.contentType,
        size: imported.size,
        fileName: asset.fileName ?? null,
      },
    });
    logger.info(
      `[ResolverPersist][${args.jobId}] Archived ${asset.kind} asset ${archivedAssets.length}/${mediaAssets.length} (${imported.size} bytes, role=${asset.role ?? "unknown"}) in ${elapsedMs(assetStartedAt)}ms`,
    );
  }

  return archivedAssets;
}

export async function persistResolvedLinkContent(
  args: PersistResolvedLinkContentArgs,
) {
  const startedAt = Date.now();
  const sourceAssetCount = args.content.archivableAssets?.length ?? 0;
  logger.info(
    `[ResolverPersist][${args.jobId}] Starting persist for bookmark ${args.bookmarkId}: sourceAssets=${sourceAssetCount}, htmlBytes=${Buffer.byteLength(args.content.htmlContent ?? "", "utf8")}, fullPageArchive=${serverConfig.crawler.fullPageArchive}`,
  );

  const archiveAssetsStartedAt = Date.now();
  const archivedAssets = await archiveResolvedAssets({
    assets: args.content.archivableAssets,
    userId: args.userId,
    bookmarkId: args.bookmarkId,
    jobId: args.jobId,
    abortSignal: args.abortSignal,
    runProxy: args.runProxy,
  });
  logger.info(
    `[ResolverPersist][${args.jobId}] Archived ${archivedAssets.length}/${sourceAssetCount} resolved asset(s) in ${elapsedMs(archiveAssetsStartedAt)}ms`,
  );
  const replaceAssetsStartedAt = Date.now();
  const htmlContent = replaceArchivedAssetUrls(
    args.content.htmlContent,
    archivedAssets.flatMap((asset) =>
      asset.originalUrl
        ? [
            {
              originalUrl: asset.originalUrl,
              assetUrl: asset.assetUrl,
            },
          ]
        : [],
    ),
  );
  logger.info(
    `[ResolverPersist][${args.jobId}] Replaced archived asset URLs in ${elapsedMs(replaceAssetsStartedAt)}ms`,
  );

  const storeHtmlStartedAt = Date.now();
  const htmlContentAssetInfo = await storeHtmlContent(
    htmlContent ?? undefined,
    args.userId,
    args.jobId,
  );
  logger.info(
    `[ResolverPersist][${args.jobId}] Stored resolver HTML as ${htmlContentAssetInfo.result}${htmlContentAssetInfo.result === "stored" ? ` (${htmlContentAssetInfo.size} bytes)` : ""} in ${elapsedMs(storeHtmlStartedAt)}ms`,
  );
  args.abortSignal.throwIfAborted();

  const archivedBannerAsset = archivedAssets.find(
    (asset) => asset.dbAsset.assetType === AssetTypes.LINK_BANNER_IMAGE,
  );
  const archivedVideoAsset = archivedAssets.find(
    (asset) => asset.dbAsset.assetType === AssetTypes.LINK_VIDEO,
  );
  const imageAssetInfo =
    !archivedBannerAsset &&
    args.content.imageUrl &&
    args.content.imageUrl.startsWith("http")
      ? await (async () => {
          const bannerStartedAt = Date.now();
          const result = await downloadAndStoreImage(
            args.content.imageUrl!,
            args.userId,
            args.jobId,
            args.abortSignal,
            args.runProxy,
          );
          logger.info(
            `[ResolverPersist][${args.jobId}] Downloaded fallback banner image ${result ? `(${result.size} bytes)` : "(skipped)"} in ${elapsedMs(bannerStartedAt)}ms`,
          );
          return result;
        })()
      : null;
  args.abortSignal.throwIfAborted();

  const inlineHtmlContent =
    htmlContentAssetInfo.result === "store_inline"
      ? (htmlContent ?? null)
      : null;
  const assetDeletionTasks: Promise<void>[] = [];

  const dbStartedAt = Date.now();
  await db.transaction((txn) => {
    txn
      .update(bookmarkLinks)
      .set({
        url: args.content.finalUrl ?? undefined,
        title: args.content.title,
        description: args.content.description,
        imageUrl: args.content.imageUrl,
        favicon: args.content.favicon,
        author: args.content.author,
        publisher: args.content.publisher,
        datePublished: parseDate(args.content.datePublished),
        dateModified: parseDate(args.content.dateModified),
        htmlContent: inlineHtmlContent,
        contentAssetId:
          htmlContentAssetInfo.result === "stored"
            ? htmlContentAssetInfo.assetId
            : null,
        crawledAt: new Date(),
        crawlErrorSource: null,
        crawlErrorCode: null,
        crawlErrorMessage: null,
        crawlErrorRetryable: null,
        crawlErrorAt: null,
      })
      .where(eq(bookmarkLinks.id, args.bookmarkId))
      .run();

    if (htmlContentAssetInfo.result === "stored") {
      updateAsset(
        args.oldContentAssetId,
        {
          id: htmlContentAssetInfo.assetId,
          bookmarkId: args.bookmarkId,
          userId: args.userId,
          assetType: AssetTypes.LINK_HTML_CONTENT,
          contentType: ASSET_TYPES.TEXT_HTML,
          size: htmlContentAssetInfo.size,
          fileName: null,
        },
        txn,
      );
      assetDeletionTasks.push(
        silentDeleteAsset(args.userId, args.oldContentAssetId),
      );
    }

    if (imageAssetInfo) {
      updateAsset(
        args.oldImageAssetId,
        {
          id: imageAssetInfo.assetId,
          bookmarkId: args.bookmarkId,
          userId: args.userId,
          assetType: AssetTypes.LINK_BANNER_IMAGE,
          contentType: imageAssetInfo.contentType,
          size: imageAssetInfo.size,
        },
        txn,
      );
      assetDeletionTasks.push(
        silentDeleteAsset(args.userId, args.oldImageAssetId),
      );
    } else if (archivedBannerAsset) {
      updateAsset(args.oldImageAssetId, archivedBannerAsset.dbAsset, txn);
      assetDeletionTasks.push(
        silentDeleteAsset(args.userId, args.oldImageAssetId),
      );
    }

    if (archivedVideoAsset) {
      updateAsset(args.oldVideoAssetId, archivedVideoAsset.dbAsset, txn);
      assetDeletionTasks.push(
        silentDeleteAsset(args.userId, args.oldVideoAssetId),
      );
    }

    const contentAssets = archivedAssets
      .filter(
        (asset) =>
          asset !== archivedBannerAsset && asset !== archivedVideoAsset,
      )
      .map((asset) => asset.dbAsset);
    if (contentAssets.length > 0) {
      txn.insert(assets).values(contentAssets).run();
    }
  });
  logger.info(
    `[ResolverPersist][${args.jobId}] Wrote bookmark link and ${archivedAssets.length} asset row(s) in ${elapsedMs(dbStartedAt)}ms`,
  );

  if (htmlContent && serverConfig.crawler.fullPageArchive) {
    const archiveStartedAt = Date.now();
    logger.info(
      `[ResolverPersist][${args.jobId}] Starting full-page archive for resolver HTML`,
    );
    const archiveHtmlContent = replaceArchivedAssetUrls(
      htmlContent,
      archivedAssets
        .filter((asset) => asset.dataUrl)
        .map((asset) => ({
          originalUrl: asset.assetUrl,
          assetUrl: asset.dataUrl!,
        })),
    );
    const archiveResult = await archiveWebpage(
      wrapResolvedArchiveHtml(
        absolutizeLocalAssetUrls(archiveHtmlContent ?? htmlContent),
      ),
      args.content.finalUrl ?? args.sourceUrl,
      args.userId,
      args.jobId,
      args.abortSignal,
      args.runProxy,
    );

    if (archiveResult) {
      logger.info(
        `[ResolverPersist][${args.jobId}] Full-page archive stored (${archiveResult.size} bytes) in ${elapsedMs(archiveStartedAt)}ms`,
      );
      await db.transaction((txn) => {
        updateAsset(
          args.oldFullPageArchiveAssetId,
          {
            id: archiveResult.assetId,
            bookmarkId: args.bookmarkId,
            userId: args.userId,
            assetType: AssetTypes.LINK_FULL_PAGE_ARCHIVE,
            contentType: archiveResult.contentType,
            size: archiveResult.size,
            fileName: null,
          },
          txn,
        );
      });
      if (args.oldFullPageArchiveAssetId) {
        assetDeletionTasks.push(
          silentDeleteAsset(args.userId, args.oldFullPageArchiveAssetId),
        );
      }
    } else {
      logger.warn(
        `[ResolverPersist][${args.jobId}] Full-page archive returned no asset after ${elapsedMs(archiveStartedAt)}ms`,
      );
    }
  }

  const deleteStartedAt = Date.now();
  await Promise.all(assetDeletionTasks);
  logger.info(
    `[ResolverPersist][${args.jobId}] Completed persist for bookmark ${args.bookmarkId} in ${elapsedMs(startedAt)}ms (oldAssetDeleteMs=${elapsedMs(deleteStartedAt)})`,
  );
}

export async function markLinkResolverFailure(
  bookmarkId: string,
  error: StructuredCrawlError | string,
) {
  const structured =
    typeof error === "string"
      ? {
          source: "link_resolver" as const,
          code: "UNKNOWN" as const,
          message: error,
          retryable: false,
        }
      : error;

  await db
    .update(bookmarkLinks)
    .set({
      crawlStatus: "failure",
      description: structured.message,
      crawlErrorSource: structured.source,
      crawlErrorCode: structured.code,
      crawlErrorMessage: structured.message,
      crawlErrorRetryable: structured.retryable,
      crawlErrorAt: new Date(),
    })
    .where(eq(bookmarkLinks.id, bookmarkId));
}
