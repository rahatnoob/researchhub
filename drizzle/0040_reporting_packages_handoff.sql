CREATE TABLE `review_evidence_packages` (
	`id` text PRIMARY KEY NOT NULL,
	`tenant_id` text NOT NULL,
	`review_id` text NOT NULL,
	`package_number` integer NOT NULL,
	`kind` text DEFAULT 'draft' NOT NULL,
	`label` text NOT NULL,
	`external_manuscript_id` text,
	`submission_id` text,
	`protocol_revision` integer DEFAULT 0 NOT NULL,
	`included_count` integer DEFAULT 0 NOT NULL,
	`findings_count` integer DEFAULT 0 NOT NULL,
	`digest` text NOT NULL,
	`manifest` text NOT NULL,
	`created_by_id` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`tenant_id`) REFERENCES `tenants`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`review_id`) REFERENCES `literature_reviews`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`external_manuscript_id`) REFERENCES `review_external_manuscripts`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`submission_id`) REFERENCES `submissions`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`created_by_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `review_evidence_pkg_review_num_idx` ON `review_evidence_packages` (`review_id`,`package_number`);--> statement-breakpoint
CREATE INDEX `review_evidence_pkg_tenant_review_idx` ON `review_evidence_packages` (`tenant_id`,`review_id`);--> statement-breakpoint
CREATE TABLE `review_external_manuscripts` (
	`id` text PRIMARY KEY NOT NULL,
	`tenant_id` text NOT NULL,
	`review_id` text NOT NULL,
	`version_number` integer NOT NULL,
	`label` text NOT NULL,
	`external_url` text,
	`file_name` text,
	`notes` text,
	`created_by_id` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`tenant_id`) REFERENCES `tenants`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`review_id`) REFERENCES `literature_reviews`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`created_by_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `review_ext_ms_review_version_idx` ON `review_external_manuscripts` (`review_id`,`version_number`);--> statement-breakpoint
CREATE INDEX `review_ext_ms_tenant_review_idx` ON `review_external_manuscripts` (`tenant_id`,`review_id`);--> statement-breakpoint
CREATE TABLE `review_reporting_locations` (
	`id` text PRIMARY KEY NOT NULL,
	`tenant_id` text NOT NULL,
	`review_id` text NOT NULL,
	`external_manuscript_id` text NOT NULL,
	`item_key` text NOT NULL,
	`location` text,
	`confirmed` integer DEFAULT false NOT NULL,
	`note` text,
	`confirmed_by_id` text,
	`confirmed_at` integer,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`tenant_id`) REFERENCES `tenants`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`review_id`) REFERENCES `literature_reviews`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`external_manuscript_id`) REFERENCES `review_external_manuscripts`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`confirmed_by_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `review_reporting_loc_ms_item_idx` ON `review_reporting_locations` (`external_manuscript_id`,`item_key`);--> statement-breakpoint
CREATE INDEX `review_reporting_loc_tenant_review_idx` ON `review_reporting_locations` (`tenant_id`,`review_id`);--> statement-breakpoint
ALTER TABLE `literature_reviews` ADD `handoff_manuscript_id` text;