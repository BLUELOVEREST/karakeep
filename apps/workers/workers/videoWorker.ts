import fs from "fs";
import path from "node:path";

import { db } from "@karakeep/db";
import { AssetTypes } from "@karakeep/db/schema";
import {
  addLogFields,
  ASSET_TYPES,
  newAssetId,
  QuotaService,
  saveAssetFromFile,
  silentDeleteAsset,
  StorageQuotaError,
  VideoWorkerQueue,
  ZVideoRequest,
  zvideoRequestSchema,
} from "@karakeep/shared-server";
import { IMAGE_ASSET_TYPES, VIDEO_ASSET_TYPES } from "@karakeep/shared/assetdb";
import serverConfig from "@karakeep/shared/config";
import logger from "@karakeep/shared/logger";
import { DequeuedJob, getQueueClient } from "@karakeep/shared/queueing";

import type { VideoDownloader } from "./video/common";
import { workerStatsCounter } from "../metrics";
import { selectRunProxies } from "../network";
import { withWorkerEventLog, withWorkerTracing } from "../workerTracing";
import { getBookmarkDetails, updateAsset } from "../workerUtils";
import {
  deleteVideoFile,
  VIDEO_TMP_FOLDER as TMP_FOLDER,
} from "./video/common";
import { localVideoDownloader } from "./video/localVideoDownloader";
import { remoteVideoDownloader } from "./video/remoteVideoDownloader";
import {
  isDouyinUrl,
  resolveDouyinVideoDownload,
} from "./videoDownloader/douyin";
import {
  isXiaohongshuDownloadEndpointRequired,
  isXiaohongshuUrl,
  resolveXiaohongshuMediaDownload,
} from "./videoDownloader/xiaohongshu";
import { getVideoContentTypeForDownloadedFile } from "./videoUtils";
import { captureLifecycle } from "./utils/captureLifecycle";
import { classifyCrawlError, linkResolverCrawlError } from "./utils/crawlError";
import type { StructuredCrawlError } from "./utils/crawlError";

type VideoRunResult =
  | { status: "stored" | "skipped" }
  | { status: "failed"; error: StructuredCrawlError };

const videoDownloader: VideoDownloader = serverConfig.sandbox.url
  ? remoteVideoDownloader
  : localVideoDownloader;

export class VideoWorker {
  static async build() {
    logger.info("Starting video worker ...");

    return (await getQueueClient())!.createRunner<
      ZVideoRequest,
      VideoRunResult
    >(
      VideoWorkerQueue,
      {
        run: withWorkerTracing(
          "videoWorker.run",
          withWorkerEventLog("videoWorker.run", runVideoJob),
        ),
        onComplete: async (job, result) => {
          if (job.data.captureAttemptId)
            await captureLifecycle((service) =>
              service.mediaFinished(
                job.data.bookmarkId,
                job.data.captureAttemptId!,
                result.status === "failed" ? result.error : null,
              ),
            );
          workerStatsCounter
            .labels(
              "video",
              result.status === "failed" ? "failed" : "completed",
            )
            .inc();
          const jobId = job.id;
          logger.info(
            `[VideoCrawler][${jobId}] Video Download outcome: ${result.status}`,
          );
          return Promise.resolve();
        },
        onError: async (job) => {
          if (job.numRetriesLeft === 0 && job.data?.captureAttemptId)
            await captureLifecycle((service) =>
              service.mediaFinished(
                job.data!.bookmarkId,
                job.data!.captureAttemptId!,
                classifyCrawlError(job.error, {
                  source: "asset_download",
                  fallbackCode: "DOWNLOAD_FAILED",
                }),
              ),
            );
          workerStatsCounter.labels("video", "failed").inc();
          if (job.numRetriesLeft == 0) {
            workerStatsCounter.labels("video", "failed_permanent").inc();
          }
          const jobId = job.id;
          logger.error(
            `[VideoCrawler][${jobId}] Video Download job failed: ${job.error}`,
          );
          return Promise.resolve();
        },
      },
      {
        pollIntervalMs: 1000,
        timeoutSecs: serverConfig.crawler.downloadVideoTimeout,
        concurrency: 1,
        validator: zvideoRequestSchema,
      },
    );
  }
}

function normalizeVideoContentType(contentType: string | null | undefined) {
  return contentType && VIDEO_ASSET_TYPES.has(contentType)
    ? contentType
    : ASSET_TYPES.VIDEO_MP4;
}

function normalizeImageContentType(contentType: string | null | undefined) {
  return contentType && IMAGE_ASSET_TYPES.has(contentType)
    ? contentType
    : ASSET_TYPES.IMAGE_JPEG;
}

export async function runVideoJob(
  job: DequeuedJob<ZVideoRequest>,
): Promise<VideoRunResult> {
  const jobId = job.id;
  const { bookmarkId, onDemand } = job.data;
  addLogFields<"videoWorker.run">({ "bookmark.id": bookmarkId });

  const {
    url,
    userId,
    imageAssetId: oldImageAssetId,
    videoAssetId: oldVideoAssetId,
  } = await getBookmarkDetails(bookmarkId);

  const downloadEnabled = onDemand
    ? serverConfig.crawler.downloadVideoOnDemand
    : serverConfig.crawler.downloadVideo;
  if (!downloadEnabled) {
    logger.info(
      `[VideoCrawler][${jobId}] Skipping video download from "${url}", because it is disabled in the config.`,
    );
    return { status: "skipped" };
  }

  const videoAssetId = newAssetId();
  let assetPath = `${TMP_FOLDER}/${videoAssetId}`;
  let contentType: string = ASSET_TYPES.VIDEO_MP4;
  await fs.promises.mkdir(TMP_FOLDER, { recursive: true });

  const douyinResolverEndpoint = serverConfig.crawler.douyinResolverEndpoint;
  const xiaohongshuDownloadEndpoint =
    serverConfig.crawler.xiaohongshuSpiderDownloadEndpoint;
  if (isXiaohongshuDownloadEndpointRequired(url, xiaohongshuDownloadEndpoint)) {
    logger.warn(
      `[VideoCrawler][${jobId}] Skipping Xiaohongshu video download for "${url}", because XIAOHONGSHU_SPIDER_DOWNLOAD_ENDPOINT is not configured.`,
    );
    return {
      status: "failed",
      error: linkResolverCrawlError("xiaohongshu", {
        reason: "resolver is not configured",
        retryable: false,
      }),
    };
  }

  if (xiaohongshuDownloadEndpoint && isXiaohongshuUrl(url)) {
    const resolved = await resolveXiaohongshuMediaDownload({
      endpoint: xiaohongshuDownloadEndpoint,
      url,
      abortSignal: job.abortSignal,
    });

    if (resolved.status === "failure") {
      logger.warn(
        `[VideoCrawler][${jobId}] Skipping Xiaohongshu media download for "${url}": ${resolved.reason}`,
      );
      return {
        status: "failed",
        error: linkResolverCrawlError("xiaohongshu", resolved),
      };
    }

    if (resolved.coverFile) {
      const imageAssetId = newAssetId();
      const imageContentType = normalizeImageContentType(
        resolved.coverFile.mimeType,
      );
      const sourceExtension = path.extname(resolved.coverFile.path) || ".jpg";
      const imageAssetPath = `${TMP_FOLDER}/${imageAssetId}${sourceExtension}`;
      await fs.promises.copyFile(resolved.coverFile.path, imageAssetPath);
      const imageStats = await fs.promises.stat(imageAssetPath);
      const quotaApproved = await QuotaService.checkStorageQuota(
        db,
        userId,
        imageStats.size,
      );
      await saveAssetFromFile({
        userId,
        assetId: imageAssetId,
        assetPath: imageAssetPath,
        metadata: { contentType: imageContentType },
        quotaApproved,
      });
      await db.transaction((txn) => {
        updateAsset(
          oldImageAssetId,
          {
            id: imageAssetId,
            bookmarkId,
            userId,
            assetType: AssetTypes.LINK_BANNER_IMAGE,
            contentType: imageContentType,
            size: imageStats.size,
          },
          txn,
        );
      });
      await silentDeleteAsset(userId, oldImageAssetId);
      logger.info(
        `[VideoCrawler][${jobId}] Imported Xiaohongshu cover file from "${resolved.coverFile.path}"`,
      );
    }

    if (!resolved.videoFile) {
      logger.info(
        `[VideoCrawler][${jobId}] Spider_XHS did not return a video file for "${url}". Skipping video storage.`,
      );
      return { status: "skipped" };
    }

    contentType = normalizeVideoContentType(resolved.videoFile.mimeType);
    const sourceExtension = path.extname(resolved.videoFile.path) || ".mp4";
    assetPath = `${TMP_FOLDER}/${videoAssetId}${sourceExtension}`;
    await fs.promises.copyFile(resolved.videoFile.path, assetPath);
    logger.info(
      `[VideoCrawler][${jobId}] Imported Xiaohongshu video file from "${resolved.videoFile.path}" to "${assetPath}"`,
    );
  } else if (douyinResolverEndpoint && isDouyinUrl(url)) {
    const resolved = await resolveDouyinVideoDownload({
      endpoint: douyinResolverEndpoint,
      url,
      abortSignal: job.abortSignal,
      pollIntervalMs: 2000,
      timeoutMs: serverConfig.crawler.downloadVideoTimeout * 1000,
    });

    if (resolved.status === "failure") {
      logger.warn(
        `[VideoCrawler][${jobId}] Skipping Douyin video download for "${url}": ${resolved.reason}`,
      );
      return {
        status: "failed",
        error: linkResolverCrawlError("douyin", resolved),
      };
    }

    contentType = normalizeVideoContentType(resolved.file.mimeType);
    const sourceExtension = path.extname(resolved.file.path) || ".mp4";
    assetPath = `${TMP_FOLDER}/${videoAssetId}${sourceExtension}`;
    await fs.promises.copyFile(resolved.file.path, assetPath);
    logger.info(
      `[VideoCrawler][${jobId}] Imported Douyin video file from "${resolved.file.path}" to "${assetPath}"`,
    );
  } else {
    const result = await videoDownloader.download({
      jobId,
      url,
      runProxy: selectRunProxies(),
      assetId: videoAssetId,
      abortSignal: job.abortSignal,
    });
    if (result.status === "skipped") {
      logger.info(
        `[VideoCrawler][${jobId}] Skipping video download: ${result.reason}`,
      );
      return { status: "skipped" };
    }
    if (result.status === "failed") {
      logger.error(
        `[VideoCrawler][${jobId}] Video download failed: ${result.reason}`,
      );
      return {
        status: "failed",
        error: classifyCrawlError(new Error(result.reason), {
          source: "asset_download",
          fallbackCode: "DOWNLOAD_FAILED",
        }),
      };
    }
    assetPath = result.path;
    contentType = getVideoContentTypeForDownloadedFile(null, assetPath);
  }

  // Get file size and check quota before saving
  const stats = await fs.promises.stat(assetPath);
  const fileSize = stats.size;

  try {
    const quotaApproved = await QuotaService.checkStorageQuota(
      db,
      userId,
      fileSize,
    );

    await saveAssetFromFile({
      userId,
      assetId: videoAssetId,
      assetPath,
      metadata: { contentType },
      quotaApproved,
    });

    await db.transaction((txn) => {
      updateAsset(
        oldVideoAssetId,
        {
          id: videoAssetId,
          bookmarkId,
          userId,
          assetType: AssetTypes.LINK_VIDEO,
          contentType,
          size: fileSize,
        },
        txn,
      );
    });
    await silentDeleteAsset(userId, oldVideoAssetId);

    logger.info(
      `[VideoCrawler][${jobId}] Finished downloading video from "${url}" and adding it to the database`,
    );
  } catch (error) {
    if (error instanceof StorageQuotaError) {
      logger.warn(
        `[VideoCrawler][${jobId}] Skipping video storage due to quota exceeded: ${error.message}`,
      );
      await deleteVideoFile(jobId, videoAssetId);
      return {
        status: "failed",
        error: {
          source: "asset_download",
          code: "STORAGE_QUOTA_EXCEEDED",
          message: "Storage quota exceeded.",
          retryable: false,
        },
      };
    }
    throw error;
  }
  return { status: "stored" };
}
