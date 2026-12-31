CREATE TABLE `group_pdf_transfers` (
	`file_id` text PRIMARY KEY NOT NULL,
	`transfer_id` text NOT NULL,
	`uploader_id` text NOT NULL,
	`recipient_id` text NOT NULL,
	`source_file_id` text NOT NULL,
	`source_connection_id` text NOT NULL,
	`destination_connection_id` text,
	`session` text,
	`received` integer DEFAULT 0 NOT NULL,
	`expires_at` integer NOT NULL,
	FOREIGN KEY (`file_id`) REFERENCES `zotero_files`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`uploader_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`recipient_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`source_connection_id`) REFERENCES `drive_connections`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`destination_connection_id`) REFERENCES `drive_connections`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `group_pdf_transfers_transfer_id_unique` ON `group_pdf_transfers` (`transfer_id`);