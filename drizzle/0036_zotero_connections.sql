CREATE TABLE `zotero_connections` (
	`tenant_id` text NOT NULL,
	`owner` text NOT NULL,
	`account` text NOT NULL,
	`username` text NOT NULL,
	`sealed` text NOT NULL,
	`automatic` integer DEFAULT true NOT NULL,
	`created_at` integer NOT NULL,
	PRIMARY KEY(`tenant_id`, `owner`),
	FOREIGN KEY (`tenant_id`) REFERENCES `tenants`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`owner`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
ALTER TABLE `personal_papers` ADD `zotero_account` text;--> statement-breakpoint
ALTER TABLE `personal_papers` ADD `checked_at` integer;--> statement-breakpoint
ALTER TABLE `personal_papers` ADD `sync_issue` text;