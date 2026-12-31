CREATE TABLE `literature_reviews` (
	`id` text PRIMARY KEY NOT NULL,
	`tenant_id` text NOT NULL,
	`group_id` text NOT NULL,
	`project_id` text,
	`submission_id` text,
	`title` text NOT NULL,
	`topic` text NOT NULL,
	`title_style` text DEFAULT 'descriptive' NOT NULL,
	`phase` text DEFAULT 'exploratory' NOT NULL,
	`screening_mode` text DEFAULT 'single' NOT NULL,
	`research_area` text,
	`framework_type` text DEFAULT 'picoc' NOT NULL,
	`framework_data` text DEFAULT '{}' NOT NULL,
	`topic_evaluation` text DEFAULT '{}' NOT NULL,
	`intended_contribution` text,
	`contribution_types` text DEFAULT '[]' NOT NULL,
	`objective` text,
	`registry_name` text,
	`registry_url` text,
	`search_strategy_notes` text,
	`quality_plan` text,
	`synthesis_plan` text,
	`topic_approved_by_id` text,
	`topic_approved_at` integer,
	`protocol_locked_at` integer,
	`protocol_locked_by_id` text,
	`created_by_id` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`tenant_id`) REFERENCES `tenants`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`group_id`) REFERENCES `research_groups`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`submission_id`) REFERENCES `submissions`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`topic_approved_by_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`protocol_locked_by_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`created_by_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `literature_reviews_tenant_group_idx` ON `literature_reviews` (`tenant_id`,`group_id`);--> statement-breakpoint
CREATE INDEX `literature_reviews_tenant_phase_idx` ON `literature_reviews` (`tenant_id`,`phase`);--> statement-breakpoint
CREATE TABLE `review_checklists` (
	`id` text PRIMARY KEY NOT NULL,
	`review_id` text NOT NULL,
	`kind` text NOT NULL,
	`item_key` text NOT NULL,
	`label` text NOT NULL,
	`done` integer DEFAULT false NOT NULL,
	`note` text,
	`position` integer DEFAULT 0 NOT NULL,
	`updated_by_id` text,
	`updated_at` integer,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`review_id`) REFERENCES `literature_reviews`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`updated_by_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `review_checklists_review_kind_idx` ON `review_checklists` (`review_id`,`kind`,`position`);--> statement-breakpoint
CREATE UNIQUE INDEX `review_checklists_review_kind_key_idx` ON `review_checklists` (`review_id`,`kind`,`item_key`);--> statement-breakpoint
CREATE TABLE `review_criteria` (
	`id` text PRIMARY KEY NOT NULL,
	`review_id` text NOT NULL,
	`kind` text NOT NULL,
	`code` text NOT NULL,
	`description` text NOT NULL,
	`position` integer DEFAULT 0 NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`review_id`) REFERENCES `literature_reviews`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `review_criteria_review_kind_idx` ON `review_criteria` (`review_id`,`kind`,`position`);--> statement-breakpoint
CREATE TABLE `review_protocol_changes` (
	`id` text PRIMARY KEY NOT NULL,
	`review_id` text NOT NULL,
	`section` text NOT NULL,
	`what_changed` text NOT NULL,
	`rationale` text NOT NULL,
	`changed_by_id` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`review_id`) REFERENCES `literature_reviews`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`changed_by_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `review_protocol_changes_review_idx` ON `review_protocol_changes` (`review_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `review_questions` (
	`id` text PRIMARY KEY NOT NULL,
	`review_id` text NOT NULL,
	`code` text NOT NULL,
	`question` text NOT NULL,
	`position` integer DEFAULT 0 NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`review_id`) REFERENCES `literature_reviews`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `review_questions_review_idx` ON `review_questions` (`review_id`,`position`);