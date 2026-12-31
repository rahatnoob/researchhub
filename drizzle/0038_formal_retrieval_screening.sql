CREATE TABLE `review_conflict_messages` (
	`id` text PRIMARY KEY NOT NULL,
	`tenant_id` text NOT NULL,
	`review_id` text NOT NULL,
	`study_id` text NOT NULL,
	`stage` text NOT NULL,
	`author_id` text NOT NULL,
	`kind` text DEFAULT 'comment' NOT NULL,
	`body` text NOT NULL,
	`proposed_resolution` text,
	`proposed_criterion_id` text,
	`proposed_rq_ids` text DEFAULT '[]' NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`tenant_id`) REFERENCES `tenants`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`review_id`) REFERENCES `literature_reviews`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`study_id`) REFERENCES `review_studies`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`author_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`proposed_criterion_id`) REFERENCES `review_criteria`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `review_conflict_messages_lookup_idx` ON `review_conflict_messages` (`tenant_id`,`review_id`,`study_id`,`stage`);--> statement-breakpoint
CREATE TABLE `review_import_batches` (
	`id` text PRIMARY KEY NOT NULL,
	`tenant_id` text NOT NULL,
	`review_id` text NOT NULL,
	`search_id` text,
	`format` text DEFAULT 'ris' NOT NULL,
	`file_name` text,
	`pool` text DEFAULT 'formal' NOT NULL,
	`discovery_method` text DEFAULT 'database' NOT NULL,
	`is_review` integer DEFAULT false NOT NULL,
	`is_foundational` integer DEFAULT false NOT NULL,
	`is_primary` integer DEFAULT true NOT NULL,
	`status` text DEFAULT 'draft' NOT NULL,
	`records` text DEFAULT '[]' NOT NULL,
	`total_count` integer DEFAULT 0 NOT NULL,
	`released_new_count` integer DEFAULT 0 NOT NULL,
	`released_linked_count` integer DEFAULT 0 NOT NULL,
	`released_promoted_count` integer DEFAULT 0 NOT NULL,
	`created_by_id` text,
	`released_by_id` text,
	`released_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`tenant_id`) REFERENCES `tenants`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`review_id`) REFERENCES `literature_reviews`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`search_id`) REFERENCES `review_searches`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`created_by_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`released_by_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `review_import_batches_tenant_review_status_idx` ON `review_import_batches` (`tenant_id`,`review_id`,`status`);--> statement-breakpoint
CREATE TABLE `review_screening_escalations` (
	`id` text PRIMARY KEY NOT NULL,
	`tenant_id` text NOT NULL,
	`review_id` text NOT NULL,
	`study_id` text NOT NULL,
	`stage` text NOT NULL,
	`kind` text NOT NULL,
	`status` text DEFAULT 'open' NOT NULL,
	`summary` text NOT NULL,
	`evidence_location` text,
	`created_by_id` text,
	`resolved_by_id` text,
	`resolution_note` text,
	`resolved_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`tenant_id`) REFERENCES `tenants`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`review_id`) REFERENCES `literature_reviews`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`study_id`) REFERENCES `review_studies`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`created_by_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`resolved_by_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `review_screening_escalations_tenant_review_status_idx` ON `review_screening_escalations` (`tenant_id`,`review_id`,`status`);--> statement-breakpoint
CREATE INDEX `review_screening_escalations_study_status_idx` ON `review_screening_escalations` (`study_id`,`status`);--> statement-breakpoint
CREATE TABLE `review_study_criterion_checks` (
	`id` text PRIMARY KEY NOT NULL,
	`tenant_id` text NOT NULL,
	`review_id` text NOT NULL,
	`study_id` text NOT NULL,
	`reviewer_id` text NOT NULL,
	`criterion_id` text NOT NULL,
	`status` text NOT NULL,
	`evidence_location` text,
	`note` text,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`tenant_id`) REFERENCES `tenants`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`review_id`) REFERENCES `literature_reviews`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`study_id`) REFERENCES `review_studies`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`reviewer_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`criterion_id`) REFERENCES `review_criteria`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `review_study_crit_checks_unique_idx` ON `review_study_criterion_checks` (`study_id`,`reviewer_id`,`criterion_id`);--> statement-breakpoint
CREATE INDEX `review_study_crit_checks_tenant_review_study_idx` ON `review_study_criterion_checks` (`tenant_id`,`review_id`,`study_id`);--> statement-breakpoint
CREATE TABLE `review_study_sources` (
	`id` text PRIMARY KEY NOT NULL,
	`tenant_id` text NOT NULL,
	`review_id` text NOT NULL,
	`study_id` text NOT NULL,
	`search_id` text,
	`import_batch_id` text,
	`discovery_method` text DEFAULT 'database' NOT NULL,
	`source_label` text,
	`external_identifier` text,
	`match_kind` text DEFAULT 'initial' NOT NULL,
	`added_by_id` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`tenant_id`) REFERENCES `tenants`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`review_id`) REFERENCES `literature_reviews`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`study_id`) REFERENCES `review_studies`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`search_id`) REFERENCES `review_searches`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`import_batch_id`) REFERENCES `review_import_batches`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`added_by_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `review_study_sources_tenant_review_study_idx` ON `review_study_sources` (`tenant_id`,`review_id`,`study_id`);--> statement-breakpoint
CREATE INDEX `review_study_sources_tenant_review_search_idx` ON `review_study_sources` (`tenant_id`,`review_id`,`search_id`);--> statement-breakpoint
ALTER TABLE `review_screening_votes` ADD `evidence_location` text;--> statement-breakpoint
ALTER TABLE `review_searches` ADD `run_number` integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE `review_studies` ADD `resolution_method` text;--> statement-breakpoint
ALTER TABLE `review_studies` ADD `adjudication_requested_at` integer;--> statement-breakpoint
ALTER TABLE `review_studies` ADD `retrieval_note` text;