ALTER TABLE `review_searches` ADD `source_type` text;--> statement-breakpoint
ALTER TABLE `review_searches` ADD `automation_removed` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `review_searches` ADD `other_removed` integer DEFAULT 0 NOT NULL;