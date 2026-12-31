CREATE TABLE `tenant_invites` (
	`id` text PRIMARY KEY NOT NULL,
	`tenant_id` text NOT NULL,
	`email` text NOT NULL,
	`role` text DEFAULT 'researcher' NOT NULL,
	`invited_by_id` text NOT NULL,
	`status` text DEFAULT 'pending' NOT NULL,
	`expires_at` integer,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`tenant_id`) REFERENCES `tenants`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`invited_by_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `tenant_invites_tenant_email_status_idx` ON `tenant_invites` (`tenant_id`,`email`,`status`);--> statement-breakpoint
CREATE INDEX `tenant_invites_email_status_idx` ON `tenant_invites` (`email`,`status`);--> statement-breakpoint
CREATE TABLE `tenant_memberships` (
	`tenant_id` text NOT NULL,
	`user_id` text NOT NULL,
	`role` text DEFAULT 'researcher' NOT NULL,
	`designation` text,
	`department` text,
	`disabled` integer DEFAULT false NOT NULL,
	`calendar_token_hash` text,
	`joined_at` integer NOT NULL,
	PRIMARY KEY(`tenant_id`, `user_id`),
	FOREIGN KEY (`tenant_id`) REFERENCES `tenants`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `tenant_memberships_calendar_token_hash_unique` ON `tenant_memberships` (`calendar_token_hash`);--> statement-breakpoint
CREATE INDEX `tenant_memberships_user_idx` ON `tenant_memberships` (`user_id`);--> statement-breakpoint
CREATE INDEX `tenant_memberships_tenant_role_idx` ON `tenant_memberships` (`tenant_id`,`role`);--> statement-breakpoint
CREATE TABLE `tenants` (
	`id` text PRIMARY KEY NOT NULL,
	`slug` text NOT NULL,
	`name` text NOT NULL,
	`description` text,
	`status` text DEFAULT 'active' NOT NULL,
	`logo_key` text,
	`logo_type` text,
	`accent_color` text DEFAULT 'indigo' NOT NULL,
	`registration_mode` text DEFAULT 'open' NOT NULL,
	`allowed_domains` text DEFAULT '[]' NOT NULL,
	`venue_types` text DEFAULT '["journal","conference"]' NOT NULL,
	`research_areas` text DEFAULT '[]' NOT NULL,
	`deadline_warning_days` integer DEFAULT 30 NOT NULL,
	`week_starts_on` integer DEFAULT 6 NOT NULL,
	`timezone` text DEFAULT 'Asia/Dhaka' NOT NULL,
	`created_by_id` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`created_by_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `tenants_slug_unique` ON `tenants` (`slug`);--> statement-breakpoint
CREATE INDEX `tenants_status_idx` ON `tenants` (`status`);--> statement-breakpoint
ALTER TABLE `activity_logs` ADD `tenant_id` text REFERENCES tenants(id);--> statement-breakpoint
CREATE INDEX `activity_tenant_created_idx` ON `activity_logs` (`tenant_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `activity_tenant_group_idx` ON `activity_logs` (`tenant_id`,`group_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `activity_tenant_project_idx` ON `activity_logs` (`tenant_id`,`project_id`,`created_at`);--> statement-breakpoint
ALTER TABLE `group_invites` ADD `tenant_id` text REFERENCES tenants(id);--> statement-breakpoint
CREATE INDEX `group_invites_tenant_email_status_idx` ON `group_invites` (`tenant_id`,`email`,`status`);--> statement-breakpoint
CREATE INDEX `group_invites_email_status_idx` ON `group_invites` (`email`,`status`);--> statement-breakpoint
ALTER TABLE `library_references` ADD `tenant_id` text REFERENCES tenants(id);--> statement-breakpoint
CREATE INDEX `library_references_tenant_group_idx` ON `library_references` (`tenant_id`,`group_id`);--> statement-breakpoint
ALTER TABLE `notifications` ADD `tenant_id` text REFERENCES tenants(id);--> statement-breakpoint
CREATE INDEX `notifications_user_tenant_read_idx` ON `notifications` (`user_id`,`tenant_id`,`read`);--> statement-breakpoint
ALTER TABLE `projects` ADD `tenant_id` text REFERENCES tenants(id);--> statement-breakpoint
CREATE INDEX `projects_tenant_group_idx` ON `projects` (`tenant_id`,`group_id`);--> statement-breakpoint
CREATE INDEX `projects_tenant_status_idx` ON `projects` (`tenant_id`,`status`);--> statement-breakpoint
ALTER TABLE `research_groups` ADD `tenant_id` text REFERENCES tenants(id);--> statement-breakpoint
CREATE INDEX `research_groups_tenant_idx` ON `research_groups` (`tenant_id`);--> statement-breakpoint
CREATE INDEX `research_groups_tenant_supervisor_idx` ON `research_groups` (`tenant_id`,`supervisor_id`);--> statement-breakpoint
ALTER TABLE `security_events` ADD `tenant_id` text REFERENCES tenants(id);--> statement-breakpoint
CREATE INDEX `security_events_tenant_created_idx` ON `security_events` (`tenant_id`,`created_at`);--> statement-breakpoint
ALTER TABLE `submissions` ADD `tenant_id` text REFERENCES tenants(id);--> statement-breakpoint
CREATE INDEX `submissions_tenant_group_status_idx` ON `submissions` (`tenant_id`,`group_id`,`status`);--> statement-breakpoint
ALTER TABLE `users` ADD `is_super_admin` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `venues` ADD `tenant_id` text REFERENCES tenants(id);--> statement-breakpoint
CREATE INDEX `venues_tenant_idx` ON `venues` (`tenant_id`);--> statement-breakpoint
CREATE INDEX `venues_tenant_deadline_idx` ON `venues` (`tenant_id`,`deadline`);