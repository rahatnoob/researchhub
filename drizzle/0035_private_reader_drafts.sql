CREATE TABLE `reader_drafts` (
	`tenant_id` text NOT NULL,
	`owner` text NOT NULL,
	`paper` text NOT NULL,
	`version` text NOT NULL,
	`page` integer NOT NULL,
	`body` text NOT NULL,
	`quote` text NOT NULL,
	`revision` text NOT NULL,
	PRIMARY KEY(`tenant_id`, `owner`, `paper`, `version`),
	FOREIGN KEY (`tenant_id`) REFERENCES `tenants`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`owner`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
