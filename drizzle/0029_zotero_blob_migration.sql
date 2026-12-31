CREATE TABLE `zotero_blob_migrations` (
	`file_id` text PRIMARY KEY NOT NULL,
	`connection_id` text NOT NULL,
	`source_parts` text NOT NULL,
	`session` text,
	`received` integer DEFAULT 0 NOT NULL,
	`verified_at` integer,
	FOREIGN KEY (`file_id`) REFERENCES `zotero_files`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`connection_id`) REFERENCES `drive_connections`(`id`) ON UPDATE no action ON DELETE no action
);
