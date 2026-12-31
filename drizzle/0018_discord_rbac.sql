CREATE TABLE `tenant_roles` (
	`id` text PRIMARY KEY NOT NULL,
	`tenant_id` text NOT NULL,
	`name` text NOT NULL,
	`description` text,
	`color` text DEFAULT '#6366f1' NOT NULL,
	`position` integer DEFAULT 10 NOT NULL,
	`permissions` text DEFAULT '[]' NOT NULL,
	`is_default` integer DEFAULT false NOT NULL,
	`system_key` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`tenant_id`) REFERENCES `tenants`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `tenant_roles_tenant_name_idx` ON `tenant_roles` (`tenant_id`,`name`);--> statement-breakpoint
CREATE INDEX `tenant_roles_tenant_pos_idx` ON `tenant_roles` (`tenant_id`,`position`);--> statement-breakpoint
CREATE TABLE `tenant_member_roles` (
	`tenant_id` text NOT NULL,
	`user_id` text NOT NULL,
	`role_id` text NOT NULL,
	`assigned_by_id` text,
	`assigned_at` integer NOT NULL,
	PRIMARY KEY(`tenant_id`, `user_id`, `role_id`),
	FOREIGN KEY (`tenant_id`) REFERENCES `tenants`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`role_id`) REFERENCES `tenant_roles`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`assigned_by_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `tenant_member_roles_tenant_user_idx` ON `tenant_member_roles` (`tenant_id`,`user_id`);--> statement-breakpoint
CREATE INDEX `tenant_member_roles_role_idx` ON `tenant_member_roles` (`role_id`);--> statement-breakpoint
CREATE TABLE `group_permission_overrides` (
	`id` text PRIMARY KEY NOT NULL,
	`tenant_id` text NOT NULL,
	`group_id` text NOT NULL,
	`target_type` text NOT NULL,
	`target_id` text NOT NULL,
	`allow` text DEFAULT '[]' NOT NULL,
	`deny` text DEFAULT '[]' NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`tenant_id`) REFERENCES `tenants`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`group_id`) REFERENCES `research_groups`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `group_overrides_group_target_idx` ON `group_permission_overrides` (`group_id`,`target_type`,`target_id`);--> statement-breakpoint
CREATE INDEX `group_overrides_tenant_group_idx` ON `group_permission_overrides` (`tenant_id`,`group_id`);--> statement-breakpoint
ALTER TABLE `tenant_invites` ADD `role_id` text REFERENCES tenant_roles(id);--> statement-breakpoint
INSERT OR IGNORE INTO `tenant_roles` (`id`, `tenant_id`, `name`, `description`, `color`, `position`, `permissions`, `is_default`, `system_key`, `created_at`, `updated_at`)
SELECT
	'role-' || `id` || '-admin',
	`id`,
	'Admin',
	'Full workspace administrator with unrestricted access across all groups and settings.',
	'#d97706',
	100,
	'["administrator"]',
	0,
	'admin',
	cast(unixepoch() as integer),
	cast(unixepoch() as integer)
FROM `tenants`;--> statement-breakpoint
INSERT OR IGNORE INTO `tenant_roles` (`id`, `tenant_id`, `name`, `description`, `color`, `position`, `permissions`, `is_default`, `system_key`, `created_at`, `updated_at`)
SELECT
	'role-' || `id` || '-supervisor',
	`id`,
	'Supervisor',
	'Leads assigned research groups, reviews tasks, approves papers, and manages venues.',
	'#059669',
	50,
	'["lead_groups","manage_venues"]',
	0,
	'supervisor',
	cast(unixepoch() as integer),
	cast(unixepoch() as integer)
FROM `tenants`;--> statement-breakpoint
INSERT OR IGNORE INTO `tenant_roles` (`id`, `tenant_id`, `name`, `description`, `color`, `position`, `permissions`, `is_default`, `system_key`, `created_at`, `updated_at`)
SELECT
	'role-' || `id` || '-researcher',
	`id`,
	'Researcher',
	'Default @everyone baseline role for all workspace members.',
	'#6366f1',
	0,
	'["create_submissions","contribute_reviews","contribute_library"]',
	1,
	'researcher',
	cast(unixepoch() as integer),
	cast(unixepoch() as integer)
FROM `tenants`;--> statement-breakpoint
INSERT OR IGNORE INTO `tenant_member_roles` (`tenant_id`, `user_id`, `role_id`, `assigned_at`)
SELECT
	`tenant_id`,
	`user_id`,
	'role-' || `tenant_id` || '-' || `role`,
	coalesce(`joined_at`, cast(unixepoch() as integer))
FROM `tenant_memberships`
WHERE `role` IN ('admin', 'supervisor');
