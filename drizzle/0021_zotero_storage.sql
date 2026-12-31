CREATE TABLE `zotero_files` (
	`id` text PRIMARY KEY NOT NULL,
	`owner` text NOT NULL,
	`group_id` text,
	`name` text NOT NULL,
	`size` integer NOT NULL,
	`digest` text NOT NULL,
	`parts` text DEFAULT '[]' NOT NULL,
	`received` integer DEFAULT 0 NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`owner`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`group_id`) REFERENCES `research_groups`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `zotero_owner_files` ON `zotero_files` (`owner`,`group_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `zotero_group_files` ON `zotero_files` (`group_id`);--> statement-breakpoint
CREATE TABLE `zotero_keys` (
	`id` text PRIMARY KEY NOT NULL,
	`owner` text NOT NULL,
	`scope` text NOT NULL,
	`digest` text NOT NULL,
	`session_version` integer NOT NULL,
	`created_at` integer NOT NULL,
	`expires` integer NOT NULL,
	FOREIGN KEY (`owner`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `zotero_keys_digest_unique` ON `zotero_keys` (`digest`);--> statement-breakpoint
CREATE UNIQUE INDEX `zotero_owner_scope` ON `zotero_keys` (`owner`,`scope`);