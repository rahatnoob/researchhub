CREATE TABLE `research_file_migrations` (
	`key` text PRIMARY KEY NOT NULL,
	`uploaded_by` text NOT NULL,
	`connection_id` text NOT NULL,
	`size` integer NOT NULL,
	`session` text,
	`drive_file_id` text,
	`uploaded_bytes` integer DEFAULT 0 NOT NULL,
	`verified_bytes` integer DEFAULT 0 NOT NULL,
	`completed_at` integer,
	FOREIGN KEY (`uploaded_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`connection_id`) REFERENCES `drive_connections`(`id`) ON UPDATE no action ON DELETE no action
);
