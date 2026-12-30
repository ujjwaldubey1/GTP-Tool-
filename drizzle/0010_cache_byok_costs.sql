CREATE TABLE `enrichment_cache` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`workspace_id` text DEFAULT 'default' NOT NULL,
	`cache_kind` text NOT NULL,
	`normalized_key` text NOT NULL,
	`provider_name` text NOT NULL,
	`payload_json` text NOT NULL,
	`fetched_at` text NOT NULL,
	`expires_at` text NOT NULL,
	FOREIGN KEY (`workspace_id`) REFERENCES `workspaces`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "enrichment_cache_kind_valid" CHECK("enrichment_cache"."cache_kind" IN ('domain_signals', 'domain_people', 'email_finder', 'email_verify')),
	CONSTRAINT "enrichment_cache_key_present" CHECK(length(trim("enrichment_cache"."normalized_key")) > 0),
	CONSTRAINT "enrichment_cache_provider_present" CHECK(length(trim("enrichment_cache"."provider_name")) > 0),
	CONSTRAINT "enrichment_cache_payload_json" CHECK(json_valid("enrichment_cache"."payload_json")),
	CONSTRAINT "enrichment_cache_fetched_at_utc" CHECK("enrichment_cache"."fetched_at" GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9].[0-9][0-9][0-9]Z'),
	CONSTRAINT "enrichment_cache_expires_at_utc" CHECK("enrichment_cache"."expires_at" GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9].[0-9][0-9][0-9]Z')
);
--> statement-breakpoint
CREATE UNIQUE INDEX `enrichment_cache_key_unique` ON `enrichment_cache` (`workspace_id`,`cache_kind`,`normalized_key`);
--> statement-breakpoint
CREATE TABLE `workspace_secrets` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`workspace_id` text DEFAULT 'default' NOT NULL,
	`key_name` text NOT NULL,
	`encrypted_value` text NOT NULL,
	`last4` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`workspace_id`) REFERENCES `workspaces`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "workspace_secrets_key_present" CHECK(length(trim("workspace_secrets"."key_name")) > 0),
	CONSTRAINT "workspace_secrets_encrypted_present" CHECK(length(trim("workspace_secrets"."encrypted_value")) > 0),
	CONSTRAINT "workspace_secrets_last4_present" CHECK(length(trim("workspace_secrets"."last4")) BETWEEN 1 AND 4),
	CONSTRAINT "workspace_secrets_updated_at_utc" CHECK("workspace_secrets"."updated_at" GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9].[0-9][0-9][0-9]Z')
);
--> statement-breakpoint
CREATE UNIQUE INDEX `workspace_secrets_key_unique` ON `workspace_secrets` (`workspace_id`,`key_name`);
--> statement-breakpoint
CREATE TABLE `api_usage_logs` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`workspace_id` text DEFAULT 'default' NOT NULL,
	`run_id` integer,
	`provider` text NOT NULL,
	`operation` text NOT NULL,
	`outcome` text NOT NULL,
	`estimated_cost_usd` real DEFAULT 0 NOT NULL,
	`saved_cost_usd` real DEFAULT 0 NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`workspace_id`) REFERENCES `workspaces`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`run_id`) REFERENCES `runs`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "api_usage_logs_provider_present" CHECK(length(trim("api_usage_logs"."provider")) > 0),
	CONSTRAINT "api_usage_logs_operation_present" CHECK(length(trim("api_usage_logs"."operation")) > 0),
	CONSTRAINT "api_usage_logs_outcome_valid" CHECK("api_usage_logs"."outcome" IN ('paid_call', 'cache_hit', 'prefilter_saved', 'dry_run')),
	CONSTRAINT "api_usage_logs_costs_valid" CHECK("api_usage_logs"."estimated_cost_usd" >= 0 AND "api_usage_logs"."saved_cost_usd" >= 0),
	CONSTRAINT "api_usage_logs_created_at_utc" CHECK("api_usage_logs"."created_at" GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9].[0-9][0-9][0-9]Z')
);
--> statement-breakpoint
CREATE INDEX `api_usage_logs_workspace_idx` ON `api_usage_logs` (`workspace_id`,`created_at`);
