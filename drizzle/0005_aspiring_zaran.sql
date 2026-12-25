CREATE TABLE `app_settings` (
	`id` integer PRIMARY KEY NOT NULL,
	`lab_name` text DEFAULT 'ResearchHub' NOT NULL,
	`lab_description` text,
	`logo_key` text,
	`logo_type` text,
	`accent_color` text DEFAULT 'indigo' NOT NULL,
	`registration_mode` text DEFAULT 'open' NOT NULL,
	`allowed_domains` text DEFAULT '[]' NOT NULL,
	`venue_types` text DEFAULT '["journal","conference"]' NOT NULL,
	`research_areas` text DEFAULT '[]' NOT NULL,
	`deadline_warning_days` integer DEFAULT 30 NOT NULL,
	`updated_at` integer
);
--> statement-breakpoint
ALTER TABLE `projects` ADD `research_area` text;--> statement-breakpoint
ALTER TABLE `submissions` ADD `research_area` text;--> statement-breakpoint
ALTER TABLE `tasks` ADD `completed_at` integer;--> statement-breakpoint
CREATE INDEX `tasks_completed_idx` ON `tasks` (`completed_at`);--> statement-breakpoint
UPDATE `tasks` SET `completed_at` = `updated_at` WHERE `status` = 'done';