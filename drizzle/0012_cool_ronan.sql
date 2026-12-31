CREATE TABLE `review_screening_votes` (
	`id` text PRIMARY KEY NOT NULL,
	`tenant_id` text NOT NULL,
	`review_id` text NOT NULL,
	`study_id` text NOT NULL,
	`stage` text NOT NULL,
	`reviewer_id` text NOT NULL,
	`vote` text NOT NULL,
	`criterion_id` text,
	`reason` text,
	`decided_at` integer NOT NULL,
	FOREIGN KEY (`tenant_id`) REFERENCES `tenants`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`review_id`) REFERENCES `literature_reviews`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`study_id`) REFERENCES `review_studies`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`reviewer_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`criterion_id`) REFERENCES `review_criteria`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `review_screening_votes_unique_idx` ON `review_screening_votes` (`study_id`,`stage`,`reviewer_id`);--> statement-breakpoint
CREATE INDEX `review_screening_votes_tenant_review_idx` ON `review_screening_votes` (`tenant_id`,`review_id`,`stage`);--> statement-breakpoint
CREATE TABLE `review_searches` (
	`id` text PRIMARY KEY NOT NULL,
	`tenant_id` text NOT NULL,
	`review_id` text NOT NULL,
	`phase` text DEFAULT 'formal' NOT NULL,
	`database_name` text NOT NULL,
	`query_string` text NOT NULL,
	`concepts` text DEFAULT '[]' NOT NULL,
	`filters_note` text,
	`searched_at` integer NOT NULL,
	`records_retrieved` integer DEFAULT 0 NOT NULL,
	`duplicates_removed` integer DEFAULT 0 NOT NULL,
	`pilot_check_note` text,
	`created_by_id` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`tenant_id`) REFERENCES `tenants`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`review_id`) REFERENCES `literature_reviews`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`created_by_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `review_searches_tenant_review_idx` ON `review_searches` (`tenant_id`,`review_id`,`searched_at`);--> statement-breakpoint
CREATE TABLE `review_studies` (
	`id` text PRIMARY KEY NOT NULL,
	`tenant_id` text NOT NULL,
	`review_id` text NOT NULL,
	`reference_id` text NOT NULL,
	`paper_code` text NOT NULL,
	`pool` text DEFAULT 'formal' NOT NULL,
	`source_search_id` text,
	`discovery_method` text DEFAULT 'database' NOT NULL,
	`seeded_from_study_id` text,
	`is_review` integer DEFAULT false NOT NULL,
	`is_foundational` integer DEFAULT false NOT NULL,
	`is_primary` integer DEFAULT true NOT NULL,
	`abstract` text,
	`reading_status` text DEFAULT 'not_screened' NOT NULL,
	`screening_stage` text DEFAULT 'title_abstract' NOT NULL,
	`final_decision` text DEFAULT 'pending' NOT NULL,
	`full_text_status` text DEFAULT 'unknown' NOT NULL,
	`exclusion_criterion_id` text,
	`exclusion_reason` text,
	`rq_ids` text DEFAULT '[]' NOT NULL,
	`added_by_id` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`tenant_id`) REFERENCES `tenants`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`review_id`) REFERENCES `literature_reviews`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`reference_id`) REFERENCES `library_references`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`source_search_id`) REFERENCES `review_searches`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`exclusion_criterion_id`) REFERENCES `review_criteria`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`added_by_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `review_studies_review_ref_idx` ON `review_studies` (`review_id`,`reference_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `review_studies_review_code_idx` ON `review_studies` (`review_id`,`paper_code`);--> statement-breakpoint
CREATE INDEX `review_studies_tenant_review_pool_idx` ON `review_studies` (`tenant_id`,`review_id`,`pool`,`final_decision`);