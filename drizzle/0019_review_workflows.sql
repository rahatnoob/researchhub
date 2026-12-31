CREATE TABLE `review_answers` (
	`id` text PRIMARY KEY NOT NULL,
	`review_id` text NOT NULL,
	`question_id` text NOT NULL,
	`answer` text NOT NULL,
	`study_ids` text NOT NULL,
	`certainty` text NOT NULL,
	`rationale` text NOT NULL,
	`revision` integer DEFAULT 1 NOT NULL,
	FOREIGN KEY (`review_id`) REFERENCES `literature_reviews`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`question_id`) REFERENCES `review_questions`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `answer_question` ON `review_answers` (`question_id`);--> statement-breakpoint
CREATE TABLE `review_manuscript_versions` (
	`id` text PRIMARY KEY NOT NULL,
	`review_id` text NOT NULL,
	`version` integer NOT NULL,
	`draft` text NOT NULL,
	`created_by_id` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`review_id`) REFERENCES `literature_reviews`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`created_by_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `review_manuscript_versions_unique` ON `review_manuscript_versions` (`review_id`,`version`);--> statement-breakpoint
CREATE TABLE `review_observations` (
	`id` text PRIMARY KEY NOT NULL,
	`review_id` text NOT NULL,
	`study_id` text NOT NULL,
	`reviewer_id` text NOT NULL,
	`field_id` text,
	`criterion_id` text,
	`value` text NOT NULL,
	`note` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`review_id`) REFERENCES `literature_reviews`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`study_id`) REFERENCES `review_studies`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`reviewer_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`field_id`) REFERENCES `review_extraction_fields`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`criterion_id`) REFERENCES `review_quality_criteria`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `observation_extraction` ON `review_observations` (`study_id`,`field_id`,`reviewer_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `observation_quality` ON `review_observations` (`study_id`,`criterion_id`,`reviewer_id`);--> statement-breakpoint
CREATE INDEX `observation_review` ON `review_observations` (`review_id`);--> statement-breakpoint
CREATE TABLE `review_outcomes` (
	`id` text PRIMARY KEY NOT NULL,
	`review_id` text NOT NULL,
	`study_id` text NOT NULL,
	`metric` text NOT NULL,
	`value` text NOT NULL,
	`unit` text NOT NULL,
	`condition_note` text NOT NULL,
	`quote` text NOT NULL,
	`page` text NOT NULL,
	`revision` integer DEFAULT 1 NOT NULL,
	FOREIGN KEY (`review_id`) REFERENCES `literature_reviews`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`study_id`) REFERENCES `review_studies`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `outcome_review` ON `review_outcomes` (`review_id`);--> statement-breakpoint
ALTER TABLE `literature_reviews` ADD `archived_at` integer;--> statement-breakpoint
ALTER TABLE `literature_reviews` ADD `manuscript_version` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `literature_reviews` ADD `registry_id` text;--> statement-breakpoint
ALTER TABLE `literature_reviews` ADD `protocol_snapshot` text;--> statement-breakpoint
ALTER TABLE `review_criteria` ADD `domain` text;--> statement-breakpoint
ALTER TABLE `review_criteria` ADD `applicability` text;--> statement-breakpoint
ALTER TABLE `review_existing_reviews` ADD `position` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `review_extraction_fields` ADD `instructions` text;--> statement-breakpoint
ALTER TABLE `review_extraction_values` ADD `revision` integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE `review_gap_links` ADD `position` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `review_gaps` ADD `position` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `review_searches` ADD `position` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `review_searches` ADD `platform` text;--> statement-breakpoint
ALTER TABLE `review_searches` ADD `coverage_from` text;--> statement-breakpoint
ALTER TABLE `review_searches` ADD `coverage_to` text;--> statement-breakpoint
ALTER TABLE `review_searches` ADD `press_note` text;--> statement-breakpoint
ALTER TABLE `review_searches` ADD `parent_search_id` text;--> statement-breakpoint
ALTER TABLE `review_studies` ADD `report_group` text;--> statement-breakpoint
ALTER TABLE `review_studies` ADD `resolution_note` text;--> statement-breakpoint
ALTER TABLE `review_studies` ADD `resolved_by_id` text REFERENCES users(id) ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE `review_studies` ADD `assigned_reviewer_id` text REFERENCES users(id) ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE `review_studies` ADD `resolved_at` integer;--> statement-breakpoint
ALTER TABLE `review_target_venues` ADD `position` integer DEFAULT 0 NOT NULL;