CREATE TABLE `paper_pdfs` (
	`id` text PRIMARY KEY NOT NULL,
	`paper_id` text NOT NULL,
	`file_id` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`paper_id`) REFERENCES `personal_papers`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`file_id`) REFERENCES `zotero_files`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `paper_file` ON `paper_pdfs` (`paper_id`,`file_id`);--> statement-breakpoint
CREATE TABLE `personal_papers` (
	`id` text PRIMARY KEY NOT NULL,
	`tenant_id` text NOT NULL,
	`owner` text NOT NULL,
	`title` text NOT NULL,
	`authors` text,
	`year` integer,
	`doi` text,
	`venue` text,
	`created_at` integer NOT NULL,
	`remote` text,
	`baseline` text,
	`revision` integer DEFAULT 1 NOT NULL,
	FOREIGN KEY (`tenant_id`) REFERENCES `tenants`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`owner`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `personal_remote_key` ON `personal_papers` (`tenant_id`,`owner`,`remote`);--> statement-breakpoint
CREATE TABLE `reader_evidence` (
	`id` text PRIMARY KEY NOT NULL,
	`tenant_id` text NOT NULL,
	`owner` text NOT NULL,
	`note_id` text NOT NULL,
	`study_id` text NOT NULL,
	`group_id` text NOT NULL,
	`question_id` text,
	`version` text NOT NULL,
	`page` integer NOT NULL,
	`quote` text NOT NULL,
	`body` text NOT NULL,
	`revision` integer NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`tenant_id`) REFERENCES `tenants`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`owner`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`note_id`) REFERENCES `reader_notes`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`study_id`) REFERENCES `review_studies`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`group_id`) REFERENCES `research_groups`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`question_id`) REFERENCES `review_questions`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `evidence_snapshot` ON `reader_evidence` (`study_id`,`note_id`,`revision`);--> statement-breakpoint
CREATE INDEX `evidence_study` ON `reader_evidence` (`study_id`);--> statement-breakpoint
CREATE TABLE `reader_grants` (
	`id` text PRIMARY KEY NOT NULL,
	`attachment_id` text NOT NULL,
	`study_id` text NOT NULL,
	`group_id` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`attachment_id`) REFERENCES `paper_pdfs`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`study_id`) REFERENCES `review_studies`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`group_id`) REFERENCES `research_groups`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `reader_grant` ON `reader_grants` (`study_id`,`attachment_id`);--> statement-breakpoint
CREATE TABLE `reader_notes` (
	`id` text PRIMARY KEY NOT NULL,
	`tenant_id` text NOT NULL,
	`owner` text NOT NULL,
	`paper` text NOT NULL,
	`version` text NOT NULL,
	`page` integer NOT NULL,
	`quote` text NOT NULL,
	`body` text NOT NULL,
	`kind` text NOT NULL,
	`created_at` integer NOT NULL,
	`revision` integer DEFAULT 1 NOT NULL,
	`remote` text,
	`baseline` text,
	FOREIGN KEY (`tenant_id`) REFERENCES `tenants`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`owner`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `reader_private` ON `reader_notes` (`tenant_id`,`owner`,`paper`);--> statement-breakpoint
CREATE UNIQUE INDEX `reader_remote_note` ON `reader_notes` (`tenant_id`,`owner`,`remote`);--> statement-breakpoint
CREATE TABLE `reading_lists` (
	`tenant_id` text NOT NULL,
	`owner` text NOT NULL,
	`paper` text NOT NULL,
	`collection` text DEFAULT '' NOT NULL,
	`rating` integer DEFAULT 0 NOT NULL,
	`version` text DEFAULT '' NOT NULL,
	`page` integer DEFAULT 1 NOT NULL,
	PRIMARY KEY(`tenant_id`, `owner`, `paper`),
	FOREIGN KEY (`tenant_id`) REFERENCES `tenants`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`owner`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `study_pdf_history` (
	`id` text PRIMARY KEY NOT NULL,
	`study_id` text NOT NULL,
	`path` text NOT NULL,
	`name` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`study_id`) REFERENCES `review_studies`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `study_pdf_history_path_unique` ON `study_pdf_history` (`path`);--> statement-breakpoint
CREATE INDEX `pdf_history_study` ON `study_pdf_history` (`study_id`);