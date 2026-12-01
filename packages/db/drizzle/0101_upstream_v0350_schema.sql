CREATE TABLE `inAppSubscriptions` (
	`id` text PRIMARY KEY NOT NULL,
	`userId` text NOT NULL,
	`store` text,
	`productId` text,
	`status` text NOT NULL,
	`cancelAtPeriodEnd` integer DEFAULT false NOT NULL,
	`billingIssue` integer DEFAULT false NOT NULL,
	`isSandbox` integer DEFAULT false NOT NULL,
	`startDate` integer,
	`endDate` integer,
	`createdAt` integer NOT NULL,
	`modifiedAt` integer,
	FOREIGN KEY (`userId`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `inAppSubscriptions_userId_unique` ON `inAppSubscriptions` (`userId`);
--> statement-breakpoint
ALTER TABLE `highlights` ADD `prefix` text;--> statement-breakpoint
ALTER TABLE `highlights` ADD `suffix` text;
--> statement-breakpoint
DROP INDEX `assets_userId_idx`;--> statement-breakpoint
CREATE INDEX `assets_userId_size_idx` ON `assets` (`userId`,`size`,`id`,`assetType`,`bookmarkId`);--> statement-breakpoint
DROP INDEX `highlights_userId_idx`;--> statement-breakpoint
CREATE INDEX `highlights_userId_createdAt_id_idx` ON `highlights` (`userId`,`createdAt`,`id`);
