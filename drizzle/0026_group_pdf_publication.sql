CREATE TABLE `group_pdf_publications` (
	`file_id` text PRIMARY KEY NOT NULL,
	`requested_audience` text,
	`request_id` text,
	`audience` text,
	`approved_by` text,
	`drive_key` text,
	`drive_file_id` text,
	`drive_revision_id` text,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`file_id`) REFERENCES `zotero_files`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`approved_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
