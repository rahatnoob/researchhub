CREATE TABLE IF NOT EXISTS `drive_objects` (
	`path` text PRIMARY KEY NOT NULL,
	`file_id` text NOT NULL,
	`size` integer NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `drive_objects_file_id_unique` ON `drive_objects` (`file_id`);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `drive_storage` (
	`id` integer PRIMARY KEY NOT NULL,
	`sealed` text NOT NULL,
	`active` integer DEFAULT false NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `review_objectives` (
	`id` text PRIMARY KEY NOT NULL,
	`review_id` text NOT NULL,
	`code` text NOT NULL,
	`objective` text NOT NULL,
	`position` integer DEFAULT 0 NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`review_id`) REFERENCES `literature_reviews`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `review_objectives_review_idx` ON `review_objectives` (`review_id`,`position`);