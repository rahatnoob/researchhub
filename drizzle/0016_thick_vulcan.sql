ALTER TABLE `comments` ADD `review_id` text REFERENCES literature_reviews(id);--> statement-breakpoint
ALTER TABLE `comments` ADD `review_study_id` text REFERENCES review_studies(id);--> statement-breakpoint
CREATE INDEX `comments_review_idx` ON `comments` (`review_id`);--> statement-breakpoint
CREATE INDEX `comments_review_study_idx` ON `comments` (`review_study_id`);--> statement-breakpoint
ALTER TABLE `review_studies` ADD `pdf_file_name` text;--> statement-breakpoint
ALTER TABLE `review_studies` ADD `pdf_file_path` text;--> statement-breakpoint
ALTER TABLE `review_studies` ADD `pdf_uploaded_by_id` text REFERENCES users(id);--> statement-breakpoint
ALTER TABLE `review_studies` ADD `pdf_uploaded_at` integer;