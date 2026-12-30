CREATE TABLE `webhook_deliveries` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`delivery_key` text NOT NULL,
	`provider` text DEFAULT 'exa_monitor' NOT NULL,
	`status` text NOT NULL,
	`items_received` integer DEFAULT 0 NOT NULL,
	`signals_created` integer DEFAULT 0 NOT NULL,
	`signals_rejected` integer DEFAULT 0 NOT NULL,
	`received_at` text NOT NULL,
	CONSTRAINT "webhook_deliveries_key_present" CHECK(length(trim("webhook_deliveries"."delivery_key")) > 0),
	CONSTRAINT "webhook_deliveries_provider_valid" CHECK("webhook_deliveries"."provider" IN ('exa_monitor')),
	CONSTRAINT "webhook_deliveries_status_valid" CHECK("webhook_deliveries"."status" IN ('processed', 'duplicate', 'rejected', 'invalid_signature')),
	CONSTRAINT "webhook_deliveries_counts_valid" CHECK("webhook_deliveries"."items_received" >= 0 AND "webhook_deliveries"."signals_created" >= 0 AND "webhook_deliveries"."signals_rejected" >= 0 AND "webhook_deliveries"."signals_created" + "webhook_deliveries"."signals_rejected" <= "webhook_deliveries"."items_received"),
	CONSTRAINT "webhook_deliveries_invalid_empty" CHECK("webhook_deliveries"."status" <> 'invalid_signature' OR "webhook_deliveries"."items_received" = 0),
	CONSTRAINT "webhook_deliveries_received_at_utc" CHECK("webhook_deliveries"."received_at" GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9].[0-9][0-9][0-9]Z')
);
--> statement-breakpoint
CREATE UNIQUE INDEX `webhook_deliveries_key_unique` ON `webhook_deliveries` (`delivery_key`);--> statement-breakpoint
CREATE TABLE `weekly_metrics` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`week_start` text NOT NULL,
	`rows_kept` integer NOT NULL,
	`drafts_queued` integer NOT NULL,
	`sends_count` integer NOT NULL,
	`hard_bounces_count` integer NOT NULL,
	`bounce_rate` real NOT NULL,
	`replies_count` integer NOT NULL,
	`opt_outs_count` integer NOT NULL,
	`meetings_count` integer NOT NULL,
	`inbound_count` integer NOT NULL,
	`inbound_median_ms` integer,
	`computed_at` text NOT NULL,
	CONSTRAINT "weekly_metrics_week_monday" CHECK("weekly_metrics"."week_start" GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]' AND strftime('%w', "weekly_metrics"."week_start") = '1'),
	CONSTRAINT "weekly_metrics_counts_valid" CHECK("weekly_metrics"."rows_kept" >= 0 AND "weekly_metrics"."drafts_queued" >= 0 AND "weekly_metrics"."sends_count" >= 0 AND "weekly_metrics"."hard_bounces_count" >= 0 AND "weekly_metrics"."hard_bounces_count" <= "weekly_metrics"."sends_count"
        AND "weekly_metrics"."replies_count" >= 0 AND "weekly_metrics"."opt_outs_count" >= 0 AND "weekly_metrics"."opt_outs_count" <= "weekly_metrics"."replies_count"
        AND "weekly_metrics"."meetings_count" >= 0 AND "weekly_metrics"."meetings_count" <= "weekly_metrics"."replies_count" AND "weekly_metrics"."inbound_count" >= 0
        AND ("weekly_metrics"."inbound_median_ms" IS NULL OR "weekly_metrics"."inbound_median_ms" >= 0)),
	CONSTRAINT "weekly_metrics_bounce_rate_valid" CHECK("weekly_metrics"."bounce_rate" >= 0 AND "weekly_metrics"."bounce_rate" <= 1),
	CONSTRAINT "weekly_metrics_computed_at_utc" CHECK("weekly_metrics"."computed_at" GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9].[0-9][0-9][0-9]Z')
);
--> statement-breakpoint
CREATE UNIQUE INDEX `weekly_metrics_week_unique` ON `weekly_metrics` (`week_start`);--> statement-breakpoint
PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_events` (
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
	CONSTRAINT "events_timestamp_utc" CHECK("__new_events"."timestamp" GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9].[0-9][0-9][0-9]Z'),
	CONSTRAINT "events_entity_type_valid" CHECK("__new_events"."entity_type" IN ('account', 'person', 'signal', 'opportunity', 'suppression', 'run', 'export', 'brain', 'draft', 'approval', 'send', 'reply', 'inbound', 'webhook', 'metrics')),
	CONSTRAINT "events_outcome_valid" CHECK("__new_events"."outcome" IN ('created', 'updated', 'duplicate', 'suppressed', 'rejected', 'held', 'failed', 'started', 'completed')),
	CONSTRAINT "events_action_present" CHECK(length(trim("__new_events"."action")) > 0),
	CONSTRAINT "events_actor_present" CHECK(length(trim("__new_events"."actor")) > 0),
	CONSTRAINT "events_details_json" CHECK(json_valid("__new_events"."details"))
);
--> statement-breakpoint
INSERT INTO `__new_events`("id", "timestamp", "run_id", "entity_type", "entity_id", "action", "outcome", "actor", "details") SELECT "id", "timestamp", "run_id", "entity_type", "entity_id", "action", "outcome", "actor", "details" FROM `events`;--> statement-breakpoint
DROP TABLE `events`;--> statement-breakpoint
ALTER TABLE `__new_events` RENAME TO `events`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE INDEX `events_outcome_idx` ON `events` (`outcome`);--> statement-breakpoint
CREATE INDEX `events_run_idx` ON `events` (`run_id`);--> statement-breakpoint
CREATE INDEX `events_entity_idx` ON `events` (`entity_type`,`entity_id`);--> statement-breakpoint
CREATE TABLE `__new_provider_raw_logs` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`run_id` integer NOT NULL,
	`provider` text NOT NULL,
	`endpoint` text NOT NULL,
	`operation` text NOT NULL,
	`query_or_domain` text NOT NULL,
	`request_summary_json` text NOT NULL,
	`response_json` text NOT NULL,
	`http_status` integer,
	`created_at` text NOT NULL,
	FOREIGN KEY (`run_id`) REFERENCES `runs`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "provider_raw_logs_provider_present" CHECK(length(trim("__new_provider_raw_logs"."provider")) > 0),
	CONSTRAINT "provider_raw_logs_operation_valid" CHECK("__new_provider_raw_logs"."operation" IN ('discover_accounts', 'find_signals', 'inbound_lookup', 'monitor_webhook')),
	CONSTRAINT "provider_raw_logs_request_json" CHECK(json_valid("__new_provider_raw_logs"."request_summary_json")),
	CONSTRAINT "provider_raw_logs_response_json" CHECK(json_valid("__new_provider_raw_logs"."response_json")),
	CONSTRAINT "provider_raw_logs_created_at_utc" CHECK("__new_provider_raw_logs"."created_at" GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9].[0-9][0-9][0-9]Z')
);
--> statement-breakpoint
INSERT INTO `__new_provider_raw_logs`("id", "run_id", "provider", "endpoint", "operation", "query_or_domain", "request_summary_json", "response_json", "http_status", "created_at") SELECT "id", "run_id", "provider", "endpoint", "operation", "query_or_domain", "request_summary_json", "response_json", "http_status", "created_at" FROM `provider_raw_logs`;--> statement-breakpoint
DROP TABLE `provider_raw_logs`;--> statement-breakpoint
ALTER TABLE `__new_provider_raw_logs` RENAME TO `provider_raw_logs`;--> statement-breakpoint
CREATE INDEX `provider_raw_logs_run_idx` ON `provider_raw_logs` (`run_id`);--> statement-breakpoint
CREATE INDEX `provider_raw_logs_query_idx` ON `provider_raw_logs` (`query_or_domain`);--> statement-breakpoint
CREATE TABLE `__new_runs` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`kind` text NOT NULL,
	`status` text DEFAULT 'running' NOT NULL,
	`started_at` text NOT NULL,
	`ended_at` text,
	`created_count` integer DEFAULT 0 NOT NULL,
	`duplicate_count` integer DEFAULT 0 NOT NULL,
	`rejected_count` integer DEFAULT 0 NOT NULL,
	`suppressed_count` integer DEFAULT 0 NOT NULL,
	CONSTRAINT "runs_kind_valid" CHECK("__new_runs"."kind" IN ('csv_import', 'demo_seed', 'discovery', 'enrichment', 'qualification', 'drafting', 'sending', 'inbound', 'webhook', 'monday')),
	CONSTRAINT "runs_status_valid" CHECK("__new_runs"."status" IN ('running', 'completed', 'failed')),
	CONSTRAINT "runs_started_at_utc" CHECK("__new_runs"."started_at" GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9].[0-9][0-9][0-9]Z'),
	CONSTRAINT "runs_ended_at_utc" CHECK("__new_runs"."ended_at" IS NULL OR "__new_runs"."ended_at" GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9].[0-9][0-9][0-9]Z'),
	CONSTRAINT "runs_counts_non_negative" CHECK("__new_runs"."created_count" >= 0 AND "__new_runs"."duplicate_count" >= 0 AND "__new_runs"."rejected_count" >= 0 AND "__new_runs"."suppressed_count" >= 0)
);
--> statement-breakpoint
INSERT INTO `__new_runs`("id", "kind", "status", "started_at", "ended_at", "created_count", "duplicate_count", "rejected_count", "suppressed_count") SELECT "id", "kind", "status", "started_at", "ended_at", "created_count", "duplicate_count", "rejected_count", "suppressed_count" FROM `runs`;--> statement-breakpoint
DROP TABLE `runs`;--> statement-breakpoint
ALTER TABLE `__new_runs` RENAME TO `runs`;--> statement-breakpoint
CREATE TRIGGER `events_no_update` BEFORE UPDATE ON `events`
BEGIN
  SELECT RAISE(ABORT, 'events are append-only');
END;
--> statement-breakpoint
CREATE TRIGGER `events_no_delete` BEFORE DELETE ON `events`
BEGIN
  SELECT RAISE(ABORT, 'events are append-only');
END;
--> statement-breakpoint
CREATE TRIGGER `provider_raw_logs_no_update` BEFORE UPDATE ON `provider_raw_logs`
BEGIN
  SELECT RAISE(ABORT, 'provider_raw_logs are append-only');
END;
--> statement-breakpoint
CREATE TRIGGER `provider_raw_logs_no_delete` BEFORE DELETE ON `provider_raw_logs`
BEGIN
  SELECT RAISE(ABORT, 'provider_raw_logs are append-only');
END;
--> statement-breakpoint
CREATE TRIGGER `webhook_deliveries_no_update` BEFORE UPDATE ON `webhook_deliveries`
BEGIN
  SELECT RAISE(ABORT, 'webhook deliveries are append-only');
END;
--> statement-breakpoint
CREATE TRIGGER `webhook_deliveries_no_delete` BEFORE DELETE ON `webhook_deliveries`
BEGIN
  SELECT RAISE(ABORT, 'webhook deliveries are append-only');
END;
--> statement-breakpoint
CREATE TRIGGER `weekly_metrics_guard_update` BEFORE UPDATE ON `weekly_metrics`
WHEN NEW.week_start IS NOT OLD.week_start
BEGIN
  SELECT RAISE(ABORT, 'week_start cannot change');
END;
--> statement-breakpoint
CREATE TRIGGER `weekly_metrics_no_delete` BEFORE DELETE ON `weekly_metrics`
BEGIN
  SELECT RAISE(ABORT, 'weekly metrics are kept');
END;
--> statement-breakpoint
CREATE TRIGGER `sends_block_automation` BEFORE INSERT ON `sends`
WHEN (SELECT kind FROM runs WHERE id = NEW.run_id) IN ('monday', 'webhook')
BEGIN
  SELECT RAISE(ABORT, 'automated runs cannot send email');
END;
