INSERT OR IGNORE INTO `tenants` (`id`, `slug`, `name`, `description`, `status`, `logo_key`, `logo_type`, `accent_color`, `registration_mode`, `allowed_domains`, `venue_types`, `research_areas`, `deadline_warning_days`, `week_starts_on`, `timezone`, `created_at`, `updated_at`)
SELECT
	'tenant-default',
	'default',
	coalesce((SELECT `lab_name` FROM `app_settings` WHERE `id` = 1), 'ResearchHub'),
	(SELECT `lab_description` FROM `app_settings` WHERE `id` = 1),
	'active',
	(SELECT `logo_key` FROM `app_settings` WHERE `id` = 1),
	(SELECT `logo_type` FROM `app_settings` WHERE `id` = 1),
	coalesce((SELECT `accent_color` FROM `app_settings` WHERE `id` = 1), 'indigo'),
	coalesce((SELECT `registration_mode` FROM `app_settings` WHERE `id` = 1), 'open'),
	coalesce((SELECT `allowed_domains` FROM `app_settings` WHERE `id` = 1), '[]'),
	coalesce((SELECT `venue_types` FROM `app_settings` WHERE `id` = 1), '["journal","conference"]'),
	coalesce((SELECT `research_areas` FROM `app_settings` WHERE `id` = 1), '[]'),
	coalesce((SELECT `deadline_warning_days` FROM `app_settings` WHERE `id` = 1), 30),
	coalesce((SELECT `week_starts_on` FROM `app_settings` WHERE `id` = 1), 6),
	'Asia/Dhaka',
	coalesce((SELECT `updated_at` FROM `app_settings` WHERE `id` = 1), cast(unixepoch() as integer)),
	coalesce((SELECT `updated_at` FROM `app_settings` WHERE `id` = 1), cast(unixepoch() as integer))
WHERE NOT EXISTS (SELECT 1 FROM `tenants`)
	AND (
		EXISTS (SELECT 1 FROM `app_settings`)
		OR EXISTS (SELECT 1 FROM `users`)
		OR EXISTS (SELECT 1 FROM `research_groups`)
		OR EXISTS (SELECT 1 FROM `venues`)
	);--> statement-breakpoint
INSERT OR IGNORE INTO `tenant_memberships` (`tenant_id`, `user_id`, `role`, `designation`, `department`, `disabled`, `calendar_token_hash`, `joined_at`)
SELECT 'tenant-default', `id`, `role`, `designation`, `department`, `disabled`, `calendar_token_hash`, `created_at`
FROM `users`
WHERE EXISTS (SELECT 1 FROM `tenants` WHERE `id` = 'tenant-default')
	AND NOT EXISTS (SELECT 1 FROM `tenant_memberships` WHERE `tenant_memberships`.`user_id` = `users`.`id`);--> statement-breakpoint
UPDATE `users` SET `is_super_admin` = 1 WHERE `role` = 'admin' AND `is_super_admin` = 0;--> statement-breakpoint
UPDATE `research_groups` SET `tenant_id` = 'tenant-default' WHERE `tenant_id` IS NULL;--> statement-breakpoint
UPDATE `group_invites` SET `tenant_id` = coalesce((SELECT `research_groups`.`tenant_id` FROM `research_groups` WHERE `research_groups`.`id` = `group_invites`.`group_id`), 'tenant-default') WHERE `tenant_id` IS NULL;--> statement-breakpoint
UPDATE `projects` SET `tenant_id` = coalesce((SELECT `research_groups`.`tenant_id` FROM `research_groups` WHERE `research_groups`.`id` = `projects`.`group_id`), 'tenant-default') WHERE `tenant_id` IS NULL;--> statement-breakpoint
UPDATE `venues` SET `tenant_id` = 'tenant-default' WHERE `tenant_id` IS NULL;--> statement-breakpoint
UPDATE `submissions` SET `tenant_id` = coalesce((SELECT `research_groups`.`tenant_id` FROM `research_groups` WHERE `research_groups`.`id` = `submissions`.`group_id`), 'tenant-default') WHERE `tenant_id` IS NULL;--> statement-breakpoint
UPDATE `library_references` SET `tenant_id` = coalesce((SELECT `research_groups`.`tenant_id` FROM `research_groups` WHERE `research_groups`.`id` = `library_references`.`group_id`), 'tenant-default') WHERE `tenant_id` IS NULL;--> statement-breakpoint
UPDATE `activity_logs` SET `tenant_id` = 'tenant-default' WHERE `tenant_id` IS NULL;--> statement-breakpoint
UPDATE `notifications`
SET `tenant_id` = 'tenant-default'
WHERE `tenant_id` IS NULL
	AND `link` IS NOT NULL
	AND `link` NOT LIKE '/account%'
	AND `link` NOT LIKE '/verify-email%'
	AND `link` NOT LIKE '/platform%'
	AND `link` NOT LIKE '/workspaces%';--> statement-breakpoint
UPDATE `security_events`
SET `tenant_id` = 'tenant-default'
WHERE `tenant_id` IS NULL
	AND `type` IN ('role_changed', 'settings_changed', 'permission_denied', 'member_invited', 'member_removed', 'member_disabled', 'member_enabled');--> statement-breakpoint
DROP TABLE `app_settings`;--> statement-breakpoint
DROP INDEX `users_calendar_token_hash_unique`;--> statement-breakpoint
ALTER TABLE `users` DROP COLUMN `role`;--> statement-breakpoint
ALTER TABLE `users` DROP COLUMN `calendar_token_hash`;--> statement-breakpoint
PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_activity_logs` (
	`id` text PRIMARY KEY NOT NULL,
	`tenant_id` text NOT NULL,
	`actor_id` text NOT NULL,
	`action` text NOT NULL,
	`entity_type` text NOT NULL,
	`entity_id` text NOT NULL,
	`group_id` text,
	`project_id` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`tenant_id`) REFERENCES `tenants`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`actor_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
INSERT INTO `__new_activity_logs`("id", "tenant_id", "actor_id", "action", "entity_type", "entity_id", "group_id", "project_id", "created_at") SELECT "id", "tenant_id", "actor_id", "action", "entity_type", "entity_id", "group_id", "project_id", "created_at" FROM `activity_logs`;--> statement-breakpoint
DROP TABLE `activity_logs`;--> statement-breakpoint
ALTER TABLE `__new_activity_logs` RENAME TO `activity_logs`;--> statement-breakpoint
CREATE INDEX `activity_project_idx` ON `activity_logs` (`project_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `activity_group_idx` ON `activity_logs` (`group_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `activity_tenant_created_idx` ON `activity_logs` (`tenant_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `activity_tenant_group_idx` ON `activity_logs` (`tenant_id`,`group_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `activity_tenant_project_idx` ON `activity_logs` (`tenant_id`,`project_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `__new_group_invites` (
	`id` text PRIMARY KEY NOT NULL,
	`tenant_id` text NOT NULL,
	`group_id` text NOT NULL,
	`email` text NOT NULL,
	`invited_by_id` text NOT NULL,
	`status` text DEFAULT 'pending' NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`tenant_id`) REFERENCES `tenants`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`group_id`) REFERENCES `research_groups`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`invited_by_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
INSERT INTO `__new_group_invites`("id", "tenant_id", "group_id", "email", "invited_by_id", "status", "created_at") SELECT "id", "tenant_id", "group_id", "email", "invited_by_id", "status", "created_at" FROM `group_invites`;--> statement-breakpoint
DROP TABLE `group_invites`;--> statement-breakpoint
ALTER TABLE `__new_group_invites` RENAME TO `group_invites`;--> statement-breakpoint
CREATE INDEX `group_invites_tenant_email_status_idx` ON `group_invites` (`tenant_id`,`email`,`status`);--> statement-breakpoint
CREATE INDEX `group_invites_email_status_idx` ON `group_invites` (`email`,`status`);--> statement-breakpoint
CREATE TABLE `__new_library_references` (
	`id` text PRIMARY KEY NOT NULL,
	`tenant_id` text NOT NULL,
	`group_id` text NOT NULL,
	`citation_key` text NOT NULL,
	`entry_type` text DEFAULT 'article' NOT NULL,
	`title` text NOT NULL,
	`authors` text,
	`year` integer,
	`venue` text,
	`volume` text,
	`pages` text,
	`doi` text,
	`url` text,
	`bibtex_raw` text,
	`added_by_id` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`tenant_id`) REFERENCES `tenants`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`group_id`) REFERENCES `research_groups`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`added_by_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
INSERT INTO `__new_library_references`("id", "tenant_id", "group_id", "citation_key", "entry_type", "title", "authors", "year", "venue", "volume", "pages", "doi", "url", "bibtex_raw", "added_by_id", "created_at") SELECT "id", "tenant_id", "group_id", "citation_key", "entry_type", "title", "authors", "year", "venue", "volume", "pages", "doi", "url", "bibtex_raw", "added_by_id", "created_at" FROM `library_references`;--> statement-breakpoint
DROP TABLE `library_references`;--> statement-breakpoint
ALTER TABLE `__new_library_references` RENAME TO `library_references`;--> statement-breakpoint
CREATE UNIQUE INDEX `library_references_group_key_idx` ON `library_references` (`group_id`,`citation_key`);--> statement-breakpoint
CREATE INDEX `library_references_group_doi_idx` ON `library_references` (`group_id`,`doi`);--> statement-breakpoint
CREATE INDEX `library_references_tenant_group_idx` ON `library_references` (`tenant_id`,`group_id`);--> statement-breakpoint
CREATE TABLE `__new_projects` (
	`id` text PRIMARY KEY NOT NULL,
	`tenant_id` text NOT NULL,
	`group_id` text NOT NULL,
	`title` text NOT NULL,
	`description` text,
	`status` text DEFAULT 'planning' NOT NULL,
	`research_area` text,
	`start_date` integer,
	`end_date` integer,
	`created_by_id` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`tenant_id`) REFERENCES `tenants`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`group_id`) REFERENCES `research_groups`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`created_by_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
INSERT INTO `__new_projects`("id", "tenant_id", "group_id", "title", "description", "status", "research_area", "start_date", "end_date", "created_by_id", "created_at") SELECT "id", "tenant_id", "group_id", "title", "description", "status", "research_area", "start_date", "end_date", "created_by_id", "created_at" FROM `projects`;--> statement-breakpoint
DROP TABLE `projects`;--> statement-breakpoint
ALTER TABLE `__new_projects` RENAME TO `projects`;--> statement-breakpoint
CREATE INDEX `projects_tenant_group_idx` ON `projects` (`tenant_id`,`group_id`);--> statement-breakpoint
CREATE INDEX `projects_tenant_status_idx` ON `projects` (`tenant_id`,`status`);--> statement-breakpoint
CREATE TABLE `__new_research_groups` (
	`id` text PRIMARY KEY NOT NULL,
	`tenant_id` text NOT NULL,
	`name` text NOT NULL,
	`description` text,
	`supervisor_id` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`tenant_id`) REFERENCES `tenants`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`supervisor_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
INSERT INTO `__new_research_groups`("id", "tenant_id", "name", "description", "supervisor_id", "created_at") SELECT "id", "tenant_id", "name", "description", "supervisor_id", "created_at" FROM `research_groups`;--> statement-breakpoint
DROP TABLE `research_groups`;--> statement-breakpoint
ALTER TABLE `__new_research_groups` RENAME TO `research_groups`;--> statement-breakpoint
CREATE INDEX `research_groups_tenant_idx` ON `research_groups` (`tenant_id`);--> statement-breakpoint
CREATE INDEX `research_groups_tenant_supervisor_idx` ON `research_groups` (`tenant_id`,`supervisor_id`);--> statement-breakpoint
CREATE TABLE `__new_submissions` (
	`id` text PRIMARY KEY NOT NULL,
	`tenant_id` text NOT NULL,
	`group_id` text NOT NULL,
	`project_id` text,
	`venue_id` text,
	`title` text NOT NULL,
	`abstract` text,
	`status` text DEFAULT 'drafting' NOT NULL,
	`research_area` text,
	`corresponding_author_id` text NOT NULL,
	`approved_by_id` text,
	`approved_at` integer,
	`submitted_at` integer,
	`doi` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`tenant_id`) REFERENCES `tenants`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`group_id`) REFERENCES `research_groups`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`venue_id`) REFERENCES `venues`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`corresponding_author_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`approved_by_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
INSERT INTO `__new_submissions`("id", "tenant_id", "group_id", "project_id", "venue_id", "title", "abstract", "status", "research_area", "corresponding_author_id", "approved_by_id", "approved_at", "submitted_at", "doi", "created_at", "updated_at") SELECT "id", "tenant_id", "group_id", "project_id", "venue_id", "title", "abstract", "status", "research_area", "corresponding_author_id", "approved_by_id", "approved_at", "submitted_at", "doi", "created_at", "updated_at" FROM `submissions`;--> statement-breakpoint
DROP TABLE `submissions`;--> statement-breakpoint
ALTER TABLE `__new_submissions` RENAME TO `submissions`;--> statement-breakpoint
CREATE INDEX `submissions_group_status_idx` ON `submissions` (`group_id`,`status`);--> statement-breakpoint
CREATE INDEX `submissions_tenant_group_status_idx` ON `submissions` (`tenant_id`,`group_id`,`status`);--> statement-breakpoint
CREATE TABLE `__new_venues` (
	`id` text PRIMARY KEY NOT NULL,
	`tenant_id` text NOT NULL,
	`name` text NOT NULL,
	`type` text NOT NULL,
	`publisher` text,
	`quartile` text,
	`url` text,
	`deadline` integer,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`tenant_id`) REFERENCES `tenants`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
INSERT INTO `__new_venues`("id", "tenant_id", "name", "type", "publisher", "quartile", "url", "deadline", "created_at") SELECT "id", "tenant_id", "name", "type", "publisher", "quartile", "url", "deadline", "created_at" FROM `venues`;--> statement-breakpoint
DROP TABLE `venues`;--> statement-breakpoint
ALTER TABLE `__new_venues` RENAME TO `venues`;--> statement-breakpoint
CREATE INDEX `venues_tenant_idx` ON `venues` (`tenant_id`);--> statement-breakpoint
CREATE INDEX `venues_tenant_deadline_idx` ON `venues` (`tenant_id`,`deadline`);--> statement-breakpoint
PRAGMA foreign_keys=ON;
