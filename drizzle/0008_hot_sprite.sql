CREATE TABLE `library_references` (
	`id` text PRIMARY KEY NOT NULL,
	`group_id` text NOT NULL,
	`citation_key` text NOT NULL,
	`entry_type` text DEFAULT 'article' NOT NULL,
	`title` text NOT NULL,
	`authors` text,
	`year` integer,
	`venue` text,
	`volume` text,
	`pages` text,
	`doi` text,
	`url` text,
	`bibtex_raw` text,
	`added_by_id` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`group_id`) REFERENCES `research_groups`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`added_by_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `library_references_group_key_idx` ON `library_references` (`group_id`,`citation_key`);--> statement-breakpoint
CREATE INDEX `library_references_group_doi_idx` ON `library_references` (`group_id`,`doi`);--> statement-breakpoint
CREATE TABLE `project_references` (
	`project_id` text NOT NULL,
	`reference_id` text NOT NULL,
	PRIMARY KEY(`project_id`, `reference_id`),
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`reference_id`) REFERENCES `library_references`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `project_references_ref_idx` ON `project_references` (`reference_id`);--> statement-breakpoint
CREATE TABLE `submission_references` (
	`submission_id` text NOT NULL,
	`reference_id` text NOT NULL,
	PRIMARY KEY(`submission_id`, `reference_id`),
	FOREIGN KEY (`submission_id`) REFERENCES `submissions`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`reference_id`) REFERENCES `library_references`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `submission_references_ref_idx` ON `submission_references` (`reference_id`);--> statement-breakpoint
CREATE TABLE `task_attachments` (
	`id` text PRIMARY KEY NOT NULL,
	`task_id` text NOT NULL,
	`file_name` text NOT NULL,
	`file_path` text NOT NULL,
	`content_type` text NOT NULL,
	`size` integer NOT NULL,
	`uploaded_by_id` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`task_id`) REFERENCES `tasks`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`uploaded_by_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `task_attachments_file_path_unique` ON `task_attachments` (`file_path`);--> statement-breakpoint
CREATE INDEX `task_attachments_task_idx` ON `task_attachments` (`task_id`);--> statement-breakpoint
CREATE TABLE `task_checklist_items` (
	`id` text PRIMARY KEY NOT NULL,
	`task_id` text NOT NULL,
	`text` text NOT NULL,
	`done` integer DEFAULT false NOT NULL,
	`position` integer DEFAULT 0 NOT NULL,
	`created_by_id` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`task_id`) REFERENCES `tasks`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`created_by_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `task_checklist_task_idx` ON `task_checklist_items` (`task_id`,`position`);--> statement-breakpoint
ALTER TABLE `tasks` ADD `start_date` integer;--> statement-breakpoint
CREATE INDEX `tasks_project_status_position_idx` ON `tasks` (`project_id`,`status`,`position`);