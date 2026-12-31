CREATE TABLE `platform_settings` (
	`id` integer PRIMARY KEY DEFAULT 1 NOT NULL,
	`multi_tenant_enabled` integer DEFAULT true NOT NULL,
	`allow_self_serve_workspaces` integer DEFAULT true NOT NULL,
	`primary_tenant_id` text,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`primary_tenant_id`) REFERENCES `tenants`(`id`) ON UPDATE no action ON DELETE set null
);
