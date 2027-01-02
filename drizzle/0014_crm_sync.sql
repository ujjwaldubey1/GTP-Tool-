CREATE TABLE `crm_sync_links` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`workspace_id` text DEFAULT 'default' NOT NULL,
	`provider` text NOT NULL,
	`entity_type` text NOT NULL,
	`local_id` integer NOT NULL,
	`remote_id` text NOT NULL,
	`remote_stage` text,
	`status` text NOT NULL,
	`last_error` text,
	`last_synced_at` text NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`workspace_id`) REFERENCES `workspaces`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "crm_sync_links_provider_valid" CHECK("crm_sync_links"."provider" IN ('hubspot', 'attio', 'dry_run')),
	CONSTRAINT "crm_sync_links_entity_valid" CHECK("crm_sync_links"."entity_type" IN ('account', 'person', 'send', 'reply')),
	CONSTRAINT "crm_sync_links_local_id_valid" CHECK("crm_sync_links"."local_id" >= 1),
	CONSTRAINT "crm_sync_links_remote_id_present" CHECK(length(trim("crm_sync_links"."remote_id")) > 0),
	CONSTRAINT "crm_sync_links_status_valid" CHECK("crm_sync_links"."status" IN ('synced', 'error', 'dry_run')),
	CONSTRAINT "crm_sync_links_error_consistent" CHECK(("crm_sync_links"."status" <> 'error') OR ("crm_sync_links"."last_error" IS NOT NULL AND length(trim("crm_sync_links"."last_error")) > 0)),
	CONSTRAINT "crm_sync_links_last_synced_utc" CHECK("crm_sync_links"."last_synced_at" GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9].[0-9][0-9][0-9]Z'),
	CONSTRAINT "crm_sync_links_created_at_utc" CHECK("crm_sync_links"."created_at" GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9].[0-9][0-9][0-9]Z')
);
--> statement-breakpoint
CREATE UNIQUE INDEX `crm_sync_links_unique` ON `crm_sync_links` (`workspace_id`,`provider`,`entity_type`,`local_id`);
--> statement-breakpoint
CREATE INDEX `crm_sync_links_workspace_idx` ON `crm_sync_links` (`workspace_id`,`provider`,`entity_type`);
