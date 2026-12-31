ALTER TABLE `literature_reviews` ADD `prisma_exception_note` text;--> statement-breakpoint
ALTER TABLE `literature_reviews` ADD `prisma_exception_signature` text;--> statement-breakpoint
ALTER TABLE `review_conflict_messages` ADD `screening_round` integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE `review_extraction_values` ADD `superseded_at` integer;--> statement-breakpoint
ALTER TABLE `review_outcomes` ADD `source_observation_id` text;--> statement-breakpoint
ALTER TABLE `review_outcomes` ADD `replaces_extraction_value_id` text;--> statement-breakpoint
ALTER TABLE `review_outcomes` ADD `replaces_extraction_revision` integer;--> statement-breakpoint
ALTER TABLE `review_studies` ADD `screening_round` integer DEFAULT 1 NOT NULL;