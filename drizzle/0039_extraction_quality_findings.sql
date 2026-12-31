CREATE TABLE `review_finding_sources` (
	`id` text PRIMARY KEY NOT NULL,
	`tenant_id` text NOT NULL,
	`review_id` text NOT NULL,
	`finding_id` text NOT NULL,
	`study_id` text NOT NULL,
	`extraction_value_id` text,
	`outcome_id` text,
	`cited_revision` integer,
	`cited_value_snapshot` text,
	`stance` text DEFAULT 'supporting' NOT NULL,
	`pdf_version_id` text,
	`source_location` text,
	`note` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`tenant_id`) REFERENCES `tenants`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`review_id`) REFERENCES `literature_reviews`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`finding_id`) REFERENCES `review_findings`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`study_id`) REFERENCES `review_studies`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`extraction_value_id`) REFERENCES `review_extraction_values`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`outcome_id`) REFERENCES `review_outcomes`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`pdf_version_id`) REFERENCES `study_pdf_history`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `review_finding_sources_finding_idx` ON `review_finding_sources` (`tenant_id`,`review_id`,`finding_id`);--> statement-breakpoint
CREATE INDEX `review_finding_sources_ext_val_idx` ON `review_finding_sources` (`extraction_value_id`);--> statement-breakpoint
CREATE INDEX `review_finding_sources_study_idx` ON `review_finding_sources` (`study_id`);--> statement-breakpoint
CREATE TABLE `review_findings` (
	`id` text PRIMARY KEY NOT NULL,
	`tenant_id` text NOT NULL,
	`review_id` text NOT NULL,
	`question_id` text NOT NULL,
	`title` text NOT NULL,
	`statement` text NOT NULL,
	`conditions_note` text,
	`quality_concerns_note` text,
	`confidence_level` text,
	`confidence_rationale` text,
	`impact_status` text DEFAULT 'current' NOT NULL,
	`impact_reason` text,
	`impact_flagged_at` integer,
	`impact_reviewed_by_id` text,
	`impact_reviewed_at` integer,
	`impact_review_note` text,
	`revision` integer DEFAULT 1 NOT NULL,
	`position` integer DEFAULT 0 NOT NULL,
	`created_by_id` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`tenant_id`) REFERENCES `tenants`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`review_id`) REFERENCES `literature_reviews`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`question_id`) REFERENCES `review_questions`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`impact_reviewed_by_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`created_by_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `review_findings_tenant_review_rq_idx` ON `review_findings` (`tenant_id`,`review_id`,`question_id`,`position`);--> statement-breakpoint
CREATE INDEX `review_findings_impact_idx` ON `review_findings` (`tenant_id`,`review_id`,`impact_status`);--> statement-breakpoint
ALTER TABLE `review_answers` ADD `impact_status` text DEFAULT 'current' NOT NULL;--> statement-breakpoint
ALTER TABLE `review_answers` ADD `impact_reason` text;--> statement-breakpoint
ALTER TABLE `review_answers` ADD `impact_flagged_at` integer;--> statement-breakpoint
ALTER TABLE `review_answers` ADD `impact_reviewed_by_id` text REFERENCES users(id);--> statement-breakpoint
ALTER TABLE `review_answers` ADD `impact_reviewed_at` integer;--> statement-breakpoint
ALTER TABLE `review_extraction_values` ADD `pdf_version_id` text REFERENCES study_pdf_history(id);--> statement-breakpoint
ALTER TABLE `review_extraction_values` ADD `verification_status` text DEFAULT 'unverified' NOT NULL;--> statement-breakpoint
ALTER TABLE `review_extraction_values` ADD `verified_by_id` text REFERENCES users(id);--> statement-breakpoint
ALTER TABLE `review_extraction_values` ADD `verified_at` integer;--> statement-breakpoint
ALTER TABLE `review_extraction_values` ADD `verification_note` text;--> statement-breakpoint
ALTER TABLE `review_observations` ADD `unit` text;--> statement-breakpoint
ALTER TABLE `review_observations` ADD `condition_note` text;--> statement-breakpoint
ALTER TABLE `review_observations` ADD `source_location` text;--> statement-breakpoint
ALTER TABLE `review_observations` ADD `pdf_version_id` text REFERENCES study_pdf_history(id);--> statement-breakpoint
ALTER TABLE `review_observations` ADD `is_pilot` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `review_observations` ADD `reconciled_at` integer;--> statement-breakpoint
ALTER TABLE `review_observations` ADD `reconciled_by_id` text REFERENCES users(id);--> statement-breakpoint
ALTER TABLE `review_observations` ADD `reconciliation_disposition` text;--> statement-breakpoint
ALTER TABLE `review_quality_assessments` ADD `evidence_location` text;--> statement-breakpoint
ALTER TABLE `review_quality_assessments` ADD `pdf_version_id` text REFERENCES study_pdf_history(id);--> statement-breakpoint
ALTER TABLE `review_quality_criteria` ADD `applicable_designs` text DEFAULT '[]' NOT NULL;--> statement-breakpoint
ALTER TABLE `review_studies` ADD `study_design` text;