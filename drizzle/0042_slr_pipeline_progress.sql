ALTER TABLE `literature_reviews` ADD `searches_confirmed_at` integer;--> statement-breakpoint
ALTER TABLE `literature_reviews` ADD `searches_confirmed_by_id` text REFERENCES `users`(`id`) ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE `literature_reviews` ADD `searches_confirmed_signature` text;--> statement-breakpoint
ALTER TABLE `literature_reviews` ADD `amendment_reviewed_at` integer;--> statement-breakpoint
ALTER TABLE `literature_reviews` ADD `amendment_reviewed_by_id` text REFERENCES `users`(`id`) ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE `literature_reviews` ADD `amendment_reviewed_change_id` text;--> statement-breakpoint
ALTER TABLE `literature_reviews` ADD `reporting_confirmed_at` integer;--> statement-breakpoint
ALTER TABLE `literature_reviews` ADD `reporting_confirmed_by_id` text REFERENCES `users`(`id`) ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE `literature_reviews` ADD `reporting_confirmed_signature` text;--> statement-breakpoint
ALTER TABLE `review_answers` ADD `conclusion_status` text DEFAULT 'answered_with_evidence' NOT NULL;
