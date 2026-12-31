CREATE TABLE `dav_entries` (
	`connection_id` text NOT NULL,
	`name` text NOT NULL,
	`file_id` text NOT NULL,
	`size` integer NOT NULL,
	`updated_at` integer NOT NULL,
	PRIMARY KEY(`connection_id`, `name`),
	FOREIGN KEY (`connection_id`) REFERENCES `drive_connections`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `drive_connections` (
	`id` text PRIMARY KEY NOT NULL,
	`scope` text NOT NULL,
	`scope_id` text NOT NULL,
	`connected_by` text,
	`google_subject` text NOT NULL,
	`folder_id` text NOT NULL,
	`sealed_token` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`connected_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `drive_connection_scope` ON `drive_connections` (`scope`,`scope_id`);