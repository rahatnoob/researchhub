CREATE TABLE `zotero_drive_uploads` (
	`zotero_file_id` text PRIMARY KEY NOT NULL,
	`connection_id` text NOT NULL,
	`session` text NOT NULL,
	FOREIGN KEY (`zotero_file_id`) REFERENCES `zotero_files`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`connection_id`) REFERENCES `drive_connections`(`id`) ON UPDATE no action ON DELETE no action
);
