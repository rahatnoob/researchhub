CREATE TABLE `review_quality_assessments` (
	`id` text PRIMARY KEY NOT NULL,
	`tenant_id` text NOT NULL,
	`review_id` text NOT NULL,
	`study_id` text NOT NULL,
	`criterion_id` text NOT NULL,
	`judgment` text DEFAULT 'unclear' NOT NULL,
	`note` text,
	`assessed_by_id` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`tenant_id`) REFERENCES `tenants`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`review_id`) REFERENCES `literature_reviews`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`study_id`) REFERENCES `review_studies`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`criterion_id`) REFERENCES `review_quality_criteria`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`assessed_by_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `review_quality_assessments_study_crit_idx` ON `review_quality_assessments` (`study_id`,`criterion_id`);--> statement-breakpoint
CREATE INDEX `review_quality_assessments_tenant_review_idx` ON `review_quality_assessments` (`tenant_id`,`review_id`);--> statement-breakpoint
CREATE TABLE `review_quality_criteria` (
	`id` text PRIMARY KEY NOT NULL,
	`tenant_id` text NOT NULL,
	`review_id` text NOT NULL,
	`code` text NOT NULL,
	`question` text NOT NULL,
	`guidance` text,
	`position` integer DEFAULT 0 NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`tenant_id`) REFERENCES `tenants`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`review_id`) REFERENCES `literature_reviews`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `review_quality_criteria_review_code_idx` ON `review_quality_criteria` (`review_id`,`code`);--> statement-breakpoint
CREATE INDEX `review_quality_criteria_tenant_review_idx` ON `review_quality_criteria` (`tenant_id`,`review_id`,`position`);--> statement-breakpoint
CREATE TABLE `review_study_taxonomy` (
	`tenant_id` text NOT NULL,
	`review_id` text NOT NULL,
	`study_id` text NOT NULL,
	`node_id` text NOT NULL,
	`created_at` integer NOT NULL,
	PRIMARY KEY(`study_id`, `node_id`),
	FOREIGN KEY (`tenant_id`) REFERENCES `tenants`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`review_id`) REFERENCES `literature_reviews`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`study_id`) REFERENCES `review_studies`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`node_id`) REFERENCES `review_taxonomy_nodes`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `review_study_taxonomy_tenant_review_idx` ON `review_study_taxonomy` (`tenant_id`,`review_id`);--> statement-breakpoint
CREATE TABLE `review_target_venues` (
	`id` text PRIMARY KEY NOT NULL,
	`tenant_id` text NOT NULL,
	`review_id` text NOT NULL,
	`venue_id` text,
	`name` text NOT NULL,
	`venue_type` text,
	`website` text,
	`accepts_reviews` text DEFAULT 'unknown' NOT NULL,
	`scope_fit` text,
	`indexing_status` text,
	`fee_note` text,
	`method_expectations` text,
	`author_guidelines_url` text,
	`status` text DEFAULT 'candidate' NOT NULL,
	`notes` text,
	`created_by_id` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`tenant_id`) REFERENCES `tenants`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`review_id`) REFERENCES `literature_reviews`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`venue_id`) REFERENCES `venues`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`created_by_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `review_target_venues_tenant_review_idx` ON `review_target_venues` (`tenant_id`,`review_id`);--> statement-breakpoint
CREATE TABLE `review_taxonomy_nodes` (
	`id` text PRIMARY KEY NOT NULL,
	`tenant_id` text NOT NULL,
	`review_id` text NOT NULL,
	`parent_id` text,
	`name` text NOT NULL,
	`description` text,
	`position` integer DEFAULT 0 NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`tenant_id`) REFERENCES `tenants`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`review_id`) REFERENCES `literature_reviews`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `review_taxonomy_nodes_tenant_review_idx` ON `review_taxonomy_nodes` (`tenant_id`,`review_id`,`position`);--> statement-breakpoint
ALTER TABLE `literature_reviews` ADD `synthesis_approach` text DEFAULT 'narrative' NOT NULL;--> statement-breakpoint
ALTER TABLE `literature_reviews` ADD `synthesis_rationale` text;--> statement-breakpoint
ALTER TABLE `literature_reviews` ADD `manuscript_draft` text DEFAULT '{}' NOT NULL;--> statement-breakpoint
ALTER TABLE `venues` ADD `accepts_systematic_reviews` text;--> statement-breakpoint
ALTER TABLE `venues` ADD `indexing_note` text;--> statement-breakpoint
ALTER TABLE `venues` ADD `open_access_fee_note` text;--> statement-breakpoint
ALTER TABLE `venues` ADD `method_expectations` text;