CREATE TABLE `review_direction_existing_reviews` (
	`id` text PRIMARY KEY NOT NULL,
	`tenant_id` text NOT NULL,
	`review_id` text NOT NULL,
	`direction_id` text NOT NULL,
	`existing_review_id` text NOT NULL,
	`overlap_decision` text DEFAULT 'not_assessed' NOT NULL,
	`matrix_cells` text DEFAULT '{}' NOT NULL,
	`evidence_notes` text DEFAULT '{}' NOT NULL,
	`contribution_note` text,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`tenant_id`) REFERENCES `tenants`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`review_id`) REFERENCES `literature_reviews`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`direction_id`) REFERENCES `review_directions`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`existing_review_id`) REFERENCES `review_existing_reviews`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `review_dir_existing_unique_idx` ON `review_direction_existing_reviews` (`direction_id`,`existing_review_id`);--> statement-breakpoint
CREATE INDEX `review_dir_existing_tenant_review_idx` ON `review_direction_existing_reviews` (`tenant_id`,`review_id`);--> statement-breakpoint
CREATE TABLE `review_direction_studies` (
	`id` text PRIMARY KEY NOT NULL,
	`tenant_id` text NOT NULL,
	`review_id` text NOT NULL,
	`direction_id` text NOT NULL,
	`study_id` text NOT NULL,
	`relevance` text,
	`observation` text,
	`added_by_id` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`tenant_id`) REFERENCES `tenants`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`review_id`) REFERENCES `literature_reviews`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`direction_id`) REFERENCES `review_directions`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`study_id`) REFERENCES `review_studies`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`added_by_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `review_direction_studies_unique_idx` ON `review_direction_studies` (`direction_id`,`study_id`);--> statement-breakpoint
CREATE INDEX `review_direction_studies_tenant_review_idx` ON `review_direction_studies` (`tenant_id`,`review_id`);--> statement-breakpoint
CREATE TABLE `review_directions` (
	`id` text PRIMARY KEY NOT NULL,
	`tenant_id` text NOT NULL,
	`review_id` text NOT NULL,
	`title` text NOT NULL,
	`problem_statement` text,
	`status` text DEFAULT 'exploring' NOT NULL,
	`selection_rationale` text,
	`dimensions` text DEFAULT '{}' NOT NULL,
	`existing_review_dimensions` text,
	`proposed_coverage_note` text,
	`proposed_dimension_cells` text DEFAULT '{}' NOT NULL,
	`position` integer DEFAULT 0 NOT NULL,
	`created_by_id` text,
	`archived_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`tenant_id`) REFERENCES `tenants`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`review_id`) REFERENCES `literature_reviews`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`created_by_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `review_directions_tenant_review_status_idx` ON `review_directions` (`tenant_id`,`review_id`,`status`);--> statement-breakpoint
CREATE INDEX `review_directions_review_pos_idx` ON `review_directions` (`review_id`,`position`);--> statement-breakpoint
CREATE TABLE `review_protocol_imports` (
	`id` text PRIMARY KEY NOT NULL,
	`tenant_id` text NOT NULL,
	`review_id` text NOT NULL,
	`source_method` text DEFAULT 'upload' NOT NULL,
	`file_name` text,
	`file_path` text,
	`extracted_text` text,
	`items` text DEFAULT '[]' NOT NULL,
	`status` text DEFAULT 'draft' NOT NULL,
	`created_by_id` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`tenant_id`) REFERENCES `tenants`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`review_id`) REFERENCES `literature_reviews`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`created_by_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `review_protocol_imports_tenant_review_idx` ON `review_protocol_imports` (`tenant_id`,`review_id`);--> statement-breakpoint
ALTER TABLE `literature_reviews` ADD `planned_databases` text;--> statement-breakpoint
ALTER TABLE `literature_reviews` ADD `extraction_verification_mode` text DEFAULT 'single' NOT NULL;--> statement-breakpoint
ALTER TABLE `literature_reviews` ADD `extraction_plan` text;--> statement-breakpoint
ALTER TABLE `literature_reviews` ADD `quality_justification` text;--> statement-breakpoint
ALTER TABLE `literature_reviews` ADD `starting_point` text;--> statement-breakpoint
ALTER TABLE `literature_reviews` ADD `primary_direction_id` text;--> statement-breakpoint
ALTER TABLE `literature_reviews` ADD `protocol_readiness_version` integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE `review_existing_reviews` ADD `evidence_notes` text DEFAULT '{}' NOT NULL;--> statement-breakpoint
ALTER TABLE `review_existing_reviews` ADD `contribution_note` text;--> statement-breakpoint
ALTER TABLE `review_gaps` ADD `direction_id` text;--> statement-breakpoint
ALTER TABLE `review_gaps` ADD `validation_stage` text DEFAULT 'exploratory' NOT NULL;--> statement-breakpoint
ALTER TABLE `review_gaps` ADD `formal_outcome` text;--> statement-breakpoint
ALTER TABLE `review_gaps` ADD `unresolved_questions` text;--> statement-breakpoint
ALTER TABLE `review_gaps` ADD `source_evidence_id` text;--> statement-breakpoint
ALTER TABLE `review_questions` ADD `evidence_plan` text;--> statement-breakpoint
ALTER TABLE `review_questions` ADD `gap_ids` text DEFAULT '[]' NOT NULL;