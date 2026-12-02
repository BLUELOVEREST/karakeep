CREATE TABLE `videoSummary` (
	`bookmarkId` text PRIMARY KEY NOT NULL,
	`runId` text NOT NULL,
	`status` text NOT NULL,
	`updatedAt` integer NOT NULL,
	`error` text,
	`result` text,
	FOREIGN KEY (`bookmarkId`) REFERENCES `bookmarks`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
ALTER TABLE `userAIConfig` ADD `videoSummaryModel` text;