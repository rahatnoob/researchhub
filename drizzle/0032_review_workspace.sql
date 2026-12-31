CREATE TABLE `review_workspace_state` (
	`tenant_id` text NOT NULL,
	`user_id` text NOT NULL,
	`review_id` text,
	`key` text NOT NULL,
	`value` text NOT NULL,
	`revision` text NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`tenant_id`) REFERENCES `tenants`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`review_id`) REFERENCES `literature_reviews`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `review_workspace_record` ON `review_workspace_state` (`tenant_id`,`user_id`,`review_id`,`key`);--> statement-breakpoint
CREATE UNIQUE INDEX `review_workspace_preference` ON `review_workspace_state` (`tenant_id`,`user_id`,`key`) WHERE "review_workspace_state"."review_id" is null;