CREATE TABLE `accounts` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`domain` text NOT NULL,
	`name` text NOT NULL,
	`segment` text,
	`status` text DEFAULT 'new' NOT NULL,
	`source_url` text NOT NULL,
	`source_date` text NOT NULL,
	`checked_at` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	CONSTRAINT "accounts_domain_normalized" CHECK("accounts"."domain" = lower("accounts"."domain") AND "accounts"."domain" LIKE '_%._%' AND "accounts"."domain" NOT LIKE 'www.%'),
	CONSTRAINT "accounts_name_present" CHECK(length(trim("accounts"."name")) > 0),
	CONSTRAINT "accounts_status_valid" CHECK("accounts"."status" IN ('new', 'qualified', 'held', 'disqualified')),
	CONSTRAINT "accounts_source_url_valid" CHECK(("accounts"."source_url" LIKE 'http://_%' OR "accounts"."source_url" LIKE 'https://_%')),
	CONSTRAINT "accounts_source_date_valid" CHECK("accounts"."source_date" GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]'),
	CONSTRAINT "accounts_checked_at_utc" CHECK("accounts"."checked_at" GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9].[0-9][0-9][0-9]Z'),
	CONSTRAINT "accounts_created_at_utc" CHECK("accounts"."created_at" GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9].[0-9][0-9][0-9]Z'),
	CONSTRAINT "accounts_updated_at_utc" CHECK("accounts"."updated_at" GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9].[0-9][0-9][0-9]Z')
);
--> statement-breakpoint
CREATE UNIQUE INDEX `accounts_domain_unique` ON `accounts` (`domain`);--> statement-breakpoint
CREATE TABLE `events` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`timestamp` text NOT NULL,
	`run_id` integer,
	`entity_type` text NOT NULL,
	`entity_id` integer,
	`action` text NOT NULL,
	`outcome` text NOT NULL,
	`actor` text NOT NULL,
	`details` text NOT NULL,
	FOREIGN KEY (`run_id`) REFERENCES `runs`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "events_timestamp_utc" CHECK("events"."timestamp" GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9].[0-9][0-9][0-9]Z'),
	CONSTRAINT "events_entity_type_valid" CHECK("events"."entity_type" IN ('account', 'person', 'signal', 'opportunity', 'suppression', 'run', 'export')),
	CONSTRAINT "events_outcome_valid" CHECK("events"."outcome" IN ('created', 'updated', 'duplicate', 'suppressed', 'rejected', 'held', 'failed', 'started', 'completed')),
	CONSTRAINT "events_action_present" CHECK(length(trim("events"."action")) > 0),
	CONSTRAINT "events_actor_present" CHECK(length(trim("events"."actor")) > 0),
	CONSTRAINT "events_details_json" CHECK(json_valid("events"."details"))
);
--> statement-breakpoint
CREATE INDEX `events_outcome_idx` ON `events` (`outcome`);--> statement-breakpoint
CREATE INDEX `events_run_idx` ON `events` (`run_id`);--> statement-breakpoint
CREATE INDEX `events_entity_idx` ON `events` (`entity_type`,`entity_id`);--> statement-breakpoint
CREATE TABLE `outreach_opportunities` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`person_id` integer NOT NULL,
	`signal_id` integer NOT NULL,
	`source_url` text NOT NULL,
	`status` text DEFAULT 'held' NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`person_id`) REFERENCES `people`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`signal_id`) REFERENCES `signals`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "outreach_opportunities_source_url_valid" CHECK(("outreach_opportunities"."source_url" LIKE 'http://_%' OR "outreach_opportunities"."source_url" LIKE 'https://_%')),
	CONSTRAINT "outreach_opportunities_status_valid" CHECK("outreach_opportunities"."status" IN ('queued', 'held')),
	CONSTRAINT "outreach_opportunities_created_at_utc" CHECK("outreach_opportunities"."created_at" GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9].[0-9][0-9][0-9]Z')
);
--> statement-breakpoint
CREATE UNIQUE INDEX `outreach_opportunities_dedupe_unique` ON `outreach_opportunities` (`person_id`,`signal_id`,`source_url`);--> statement-breakpoint
CREATE TABLE `people` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`person_key` text NOT NULL,
	`account_id` integer NOT NULL,
	`name` text NOT NULL,
	`title` text,
	`profile_url` text,
	`email` text,
	`email_verification_status` text DEFAULT 'unchecked' NOT NULL,
	`verified_at` text,
	`source_url` text NOT NULL,
	`checked_at` text NOT NULL,
	FOREIGN KEY (`account_id`) REFERENCES `accounts`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "people_key_present" CHECK(length(trim("people"."person_key")) > 0),
	CONSTRAINT "people_name_present" CHECK(length(trim("people"."name")) > 0),
	CONSTRAINT "people_profile_url_valid" CHECK("people"."profile_url" IS NULL OR ("people"."profile_url" LIKE 'http://_%' OR "people"."profile_url" LIKE 'https://_%')),
	CONSTRAINT "people_email_normalized" CHECK("people"."email" IS NULL OR ("people"."email" = lower("people"."email") AND "people"."email" LIKE '_%@_%._%')),
	CONSTRAINT "people_verification_valid" CHECK("people"."email_verification_status" IN ('valid', 'catch_all', 'invalid', 'unknown', 'unchecked')),
	CONSTRAINT "people_verification_consistent" CHECK(("people"."email" IS NULL AND "people"."email_verification_status" = 'unchecked' AND "people"."verified_at" IS NULL)
        OR ("people"."email" IS NOT NULL AND "people"."email_verification_status" = 'unchecked' AND "people"."verified_at" IS NULL)
        OR ("people"."email" IS NOT NULL AND "people"."email_verification_status" <> 'unchecked' AND "people"."verified_at" IS NOT NULL AND "people"."verified_at" GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9].[0-9][0-9][0-9]Z')),
	CONSTRAINT "people_source_url_valid" CHECK(("people"."source_url" LIKE 'http://_%' OR "people"."source_url" LIKE 'https://_%')),
	CONSTRAINT "people_checked_at_utc" CHECK("people"."checked_at" GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9].[0-9][0-9][0-9]Z')
);
--> statement-breakpoint
CREATE UNIQUE INDEX `people_person_key_unique` ON `people` (`person_key`);--> statement-breakpoint
CREATE UNIQUE INDEX `people_email_unique` ON `people` (`email`);--> statement-breakpoint
CREATE UNIQUE INDEX `people_profile_url_unique` ON `people` (`profile_url`);--> statement-breakpoint
CREATE INDEX `people_account_idx` ON `people` (`account_id`);--> statement-breakpoint
CREATE TABLE `runs` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`kind` text NOT NULL,
	`status` text DEFAULT 'running' NOT NULL,
	`started_at` text NOT NULL,
	`ended_at` text,
	`created_count` integer DEFAULT 0 NOT NULL,
	`duplicate_count` integer DEFAULT 0 NOT NULL,
	`rejected_count` integer DEFAULT 0 NOT NULL,
	`suppressed_count` integer DEFAULT 0 NOT NULL,
	CONSTRAINT "runs_kind_valid" CHECK("runs"."kind" IN ('csv_import', 'demo_seed', 'discovery', 'enrichment')),
	CONSTRAINT "runs_status_valid" CHECK("runs"."status" IN ('running', 'completed', 'failed')),
	CONSTRAINT "runs_started_at_utc" CHECK("runs"."started_at" GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9].[0-9][0-9][0-9]Z'),
	CONSTRAINT "runs_ended_at_utc" CHECK("runs"."ended_at" IS NULL OR "runs"."ended_at" GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9].[0-9][0-9][0-9]Z'),
	CONSTRAINT "runs_counts_non_negative" CHECK("runs"."created_count" >= 0 AND "runs"."duplicate_count" >= 0 AND "runs"."rejected_count" >= 0 AND "runs"."suppressed_count" >= 0)
);
--> statement-breakpoint
CREATE TABLE `signals` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`signal_key` text NOT NULL,
	`account_id` integer NOT NULL,
	`signal_type` text NOT NULL,
	`description` text NOT NULL,
	`source_url` text NOT NULL,
	`signal_date` text NOT NULL,
	`checked_at` text NOT NULL,
	FOREIGN KEY (`account_id`) REFERENCES `accounts`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "signals_key_present" CHECK(length(trim("signals"."signal_key")) > 0),
	CONSTRAINT "signals_type_present" CHECK(length(trim("signals"."signal_type")) > 0),
	CONSTRAINT "signals_description_present" CHECK(length(trim("signals"."description")) > 0),
	CONSTRAINT "signals_source_url_valid" CHECK(("signals"."source_url" LIKE 'http://_%' OR "signals"."source_url" LIKE 'https://_%')),
	CONSTRAINT "signals_signal_date_valid" CHECK("signals"."signal_date" GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]'),
	CONSTRAINT "signals_checked_at_utc" CHECK("signals"."checked_at" GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9].[0-9][0-9][0-9]Z')
);
--> statement-breakpoint
CREATE UNIQUE INDEX `signals_signal_key_unique` ON `signals` (`signal_key`);--> statement-breakpoint
CREATE UNIQUE INDEX `signals_natural_unique` ON `signals` (`account_id`,`signal_type`,`source_url`,`signal_date`);--> statement-breakpoint
CREATE TABLE `suppression` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`type` text NOT NULL,
	`value` text NOT NULL,
	`reason` text NOT NULL,
	`added_by` text NOT NULL,
	`created_at` text NOT NULL,
	CONSTRAINT "suppression_type_valid" CHECK("suppression"."type" IN ('domain', 'email')),
	CONSTRAINT "suppression_value_normalized" CHECK(length(trim("suppression"."value")) > 0 AND "suppression"."value" = lower("suppression"."value")),
	CONSTRAINT "suppression_reason_present" CHECK(length(trim("suppression"."reason")) > 0),
	CONSTRAINT "suppression_added_by_present" CHECK(length(trim("suppression"."added_by")) > 0),
	CONSTRAINT "suppression_created_at_utc" CHECK("suppression"."created_at" GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9].[0-9][0-9][0-9]Z')
);
--> statement-breakpoint
CREATE UNIQUE INDEX `suppression_type_value_unique` ON `suppression` (`type`,`value`);