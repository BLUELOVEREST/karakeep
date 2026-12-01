ALTER TABLE `bookmarkLinks` ADD `coolapkComments` text;--> statement-breakpoint
ALTER TABLE `bookmarkLinks` ADD `coolapkCommentsAuto` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `bookmarkLinks` ADD `coolapkCommentsAttempt` integer;--> statement-breakpoint
ALTER TABLE `bookmarkLinks` ADD `coolapkCommentsUpdated` integer;--> statement-breakpoint
ALTER TABLE `bookmarkLinks` ADD `coolapkCommentsStatus` text;--> statement-breakpoint
CREATE INDEX `bookmarkLinks_coolapk_comments_due_idx` ON `bookmarkLinks` (`coolapkCommentsAuto`,`coolapkCommentsAttempt`);