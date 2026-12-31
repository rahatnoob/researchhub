CREATE TABLE `review_existing_reviews` (
	`id` text PRIMARY KEY NOT NULL,
	`tenant_id` text NOT NULL,
	`review_id` text NOT NULL,
	`study_id` text,
	`title` text NOT NULL,
	`authors_year` text NOT NULL,
	`review_type` text DEFAULT 'systematic_review' NOT NULL,
	`publication_year` integer,
	`coverage_start_year` integer,
	`coverage_end_year` integer,
	`databases_searched` text,
	`criteria_summary` text,
	`limitations` text,
	`overlap_decision` text DEFAULT 'omits_dimension' NOT NULL,
	`matrix_cells` text DEFAULT '{}' NOT NULL,
	`created_by_id` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`tenant_id`) REFERENCES `tenants`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`review_id`) REFERENCES `literature_reviews`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`study_id`) REFERENCES `review_studies`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`created_by_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `review_existing_reviews_tenant_review_idx` ON `review_existing_reviews` (`tenant_id`,`review_id`);--> statement-breakpoint
CREATE TABLE `review_extraction_fields` (
	`id` text PRIMARY KEY NOT NULL,
	`tenant_id` text NOT NULL,
	`review_id` text NOT NULL,
	`key` text NOT NULL,
	`label` text NOT NULL,
	`reading_pass` integer DEFAULT 2 NOT NULL,
	`field_type` text DEFAULT 'text' NOT NULL,
	`options` text DEFAULT '[]' NOT NULL,
	`is_starter` integer DEFAULT false NOT NULL,
	`is_comparison_context` integer DEFAULT false NOT NULL,
	`rq_id` text,
	`position` integer DEFAULT 0 NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`tenant_id`) REFERENCES `tenants`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`review_id`) REFERENCES `literature_reviews`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`rq_id`) REFERENCES `review_questions`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `review_extraction_fields_review_key_idx` ON `review_extraction_fields` (`review_id`,`key`);--> statement-breakpoint
CREATE INDEX `review_extraction_fields_tenant_review_idx` ON `review_extraction_fields` (`tenant_id`,`review_id`,`position`);--> statement-breakpoint
CREATE TABLE `review_extraction_values` (
	`id` text PRIMARY KEY NOT NULL,
	`tenant_id` text NOT NULL,
	`review_id` text NOT NULL,
	`study_id` text NOT NULL,
	`field_id` text NOT NULL,
	`status` text DEFAULT 'empty' NOT NULL,
	`value` text,
	`unit` text,
	`condition_note` text,
	`source_location` text,
	`is_pilot` integer DEFAULT false NOT NULL,
	`updated_by_id` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`tenant_id`) REFERENCES `tenants`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`review_id`) REFERENCES `literature_reviews`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`study_id`) REFERENCES `review_studies`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`field_id`) REFERENCES `review_extraction_fields`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`updated_by_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `review_extraction_values_study_field_idx` ON `review_extraction_values` (`study_id`,`field_id`);--> statement-breakpoint
CREATE INDEX `review_extraction_values_tenant_review_idx` ON `review_extraction_values` (`tenant_id`,`review_id`);--> statement-breakpoint
CREATE TABLE `review_gap_links` (
	`id` text PRIMARY KEY NOT NULL,
	`tenant_id` text NOT NULL,
	`review_id` text NOT NULL,
	`gap_id` text NOT NULL,
	`study_id` text NOT NULL,
	`stance` text DEFAULT 'supports' NOT NULL,
	`note` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`tenant_id`) REFERENCES `tenants`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`review_id`) REFERENCES `literature_reviews`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`gap_id`) REFERENCES `review_gaps`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`study_id`) REFERENCES `review_studies`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `review_gap_links_unique_idx` ON `review_gap_links` (`gap_id`,`study_id`,`stance`);--> statement-breakpoint
CREATE INDEX `review_gap_links_tenant_review_idx` ON `review_gap_links` (`tenant_id`,`review_id`);--> statement-breakpoint
CREATE TABLE `review_gaps` (
	`id` text PRIMARY KEY NOT NULL,
	`tenant_id` text NOT NULL,
	`review_id` text NOT NULL,
	`title` text NOT NULL,
	`cautious_formulation` text,
	`debate_signal` text,
	`previous_reviews_checked` text,
	`importance_note` text,
	`scope_note` text,
	`status` text DEFAULT 'candidate' NOT NULL,
	`created_by_id` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`tenant_id`) REFERENCES `tenants`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`review_id`) REFERENCES `literature_reviews`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`created_by_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `review_gaps_tenant_review_idx` ON `review_gaps` (`tenant_id`,`review_id`);--> statement-breakpoint
ALTER TABLE `literature_reviews` ADD `extraction_template` text;--> statement-breakpoint
ALTER TABLE `literature_reviews` ADD `existing_review_dimensions` text DEFAULT '[]' NOT NULL;--> statement-breakpoint
ALTER TABLE `literature_reviews` ADD `proposed_coverage_note` text;--> statement-breakpoint
ALTER TABLE `literature_reviews` ADD `proposed_dimension_cells` text DEFAULT '{}' NOT NULL;--> statement-breakpoint
ALTER TABLE `review_studies` ADD `pass_completed` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `review_studies` ADD `relevance` text;--> statement-breakpoint
ALTER TABLE `review_studies` ADD `relevance_reason` text;--> statement-breakpoint
ALTER TABLE `review_studies` ADD `authors_limitations` text;--> statement-breakpoint
ALTER TABLE `review_studies` ADD `future_work` text;--> statement-breakpoint
ALTER TABLE `review_studies` ADD `critical_observation` text;--> statement-breakpoint
ALTER TABLE `review_studies` ADD `debate_evidence` text;--> statement-breakpoint
ALTER TABLE `review_studies` ADD `potential_gap` text;--> statement-breakpoint
ALTER TABLE `review_studies` ADD `supporting_papers_note` text;