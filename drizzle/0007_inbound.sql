CREATE TABLE `inbound_leads` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`email` text NOT NULL,
	`domain` text NOT NULL,
	`account_id` integer,
	`status` text DEFAULT 'received' NOT NULL,
	`enrichment_status` text DEFAULT 'pending' NOT NULL,
	`enrichment_duration_ms` integer,
	`route_bucket` text,
	`assigned_owner` text,
	`fallback_reason` text,
	`suppression_flag` integer DEFAULT false NOT NULL,
	`brief_text` text,
	`notification_status` text,
	`notification_error` text,
	`raw_enrichment_json` text,
	`received_at` text NOT NULL,
	`completed_at` text,
	FOREIGN KEY (`account_id`) REFERENCES `accounts`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "inbound_leads_email_normalized" CHECK("inbound_leads"."email" = lower(trim("inbound_leads"."email")) AND "inbound_leads"."email" LIKE '_%@_%._%'),
	CONSTRAINT "inbound_leads_domain_normalized" CHECK("inbound_leads"."domain" = lower("inbound_leads"."domain") AND "inbound_leads"."domain" LIKE '_%._%' AND "inbound_leads"."domain" NOT LIKE 'www.%'),
	CONSTRAINT "inbound_leads_status_valid" CHECK("inbound_leads"."status" IN ('received', 'enriched', 'routed', 'fallback_human', 'duplicate')),
	CONSTRAINT "inbound_leads_enrichment_valid" CHECK("inbound_leads"."enrichment_status" IN ('pending', 'success', 'failed', 'timeout', 'skipped_personal_email', 'skipped_suppressed', 'dry_run')),
	CONSTRAINT "inbound_leads_duration_valid" CHECK("inbound_leads"."enrichment_duration_ms" IS NULL OR "inbound_leads"."enrichment_duration_ms" >= 0),
	CONSTRAINT "inbound_leads_route_valid" CHECK("inbound_leads"."route_bucket" IS NULL OR "inbound_leads"."route_bucket" IN ('web3_audit_priority', 'security_review', 'general_inbound', 'fallback_human')),
	CONSTRAINT "inbound_leads_suppression_valid" CHECK("inbound_leads"."suppression_flag" IN (0, 1)),
	CONSTRAINT "inbound_leads_notification_valid" CHECK("inbound_leads"."notification_status" IS NULL OR "inbound_leads"."notification_status" IN ('dry_run', 'sent', 'failed')),
	CONSTRAINT "inbound_leads_raw_json" CHECK("inbound_leads"."raw_enrichment_json" IS NULL OR json_valid("inbound_leads"."raw_enrichment_json")),
	CONSTRAINT "inbound_leads_received_at_utc" CHECK("inbound_leads"."received_at" GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9].[0-9][0-9][0-9]Z'),
	CONSTRAINT "inbound_leads_completed_at_utc" CHECK("inbound_leads"."completed_at" IS NULL OR "inbound_leads"."completed_at" GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9].[0-9][0-9][0-9]Z'),
	CONSTRAINT "inbound_leads_routed_complete" CHECK("inbound_leads"."status" NOT IN ('routed', 'fallback_human') OR (
        "inbound_leads"."route_bucket" IS NOT NULL AND "inbound_leads"."assigned_owner" IS NOT NULL AND length(trim("inbound_leads"."assigned_owner")) > 0
        AND "inbound_leads"."brief_text" IS NOT NULL AND "inbound_leads"."brief_text" LIKE 'Who: %' AND "inbound_leads"."completed_at" IS NOT NULL)),
	CONSTRAINT "inbound_leads_fallback_consistent" CHECK(("inbound_leads"."status" <> 'fallback_human' OR ("inbound_leads"."route_bucket" = 'fallback_human' AND "inbound_leads"."fallback_reason" IS NOT NULL AND length(trim("inbound_leads"."fallback_reason")) > 0))
        AND ("inbound_leads"."status" <> 'routed' OR ("inbound_leads"."route_bucket" <> 'fallback_human' AND "inbound_leads"."fallback_reason" IS NULL AND "inbound_leads"."suppression_flag" = 0
          AND "inbound_leads"."enrichment_status" IN ('success', 'dry_run')))),
	CONSTRAINT "inbound_leads_notification_consistent" CHECK(("inbound_leads"."notification_status" IS NULL OR "inbound_leads"."brief_text" IS NOT NULL)
        AND ("inbound_leads"."notification_status" IS NOT 'failed' OR ("inbound_leads"."notification_error" IS NOT NULL AND length(trim("inbound_leads"."notification_error")) > 0)))
);
--> statement-breakpoint
CREATE INDEX `inbound_leads_email_idx` ON `inbound_leads` (`email`,`received_at`);--> statement-breakpoint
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
	CONSTRAINT "events_entity_type_valid" CHECK("__new_events"."entity_type" IN ('account', 'person', 'signal', 'opportunity', 'suppression', 'run', 'export', 'brain', 'draft', 'approval', 'send', 'reply', 'inbound')),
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
	CONSTRAINT "provider_raw_logs_operation_valid" CHECK("__new_provider_raw_logs"."operation" IN ('discover_accounts', 'find_signals', 'inbound_lookup')),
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
	CONSTRAINT "runs_kind_valid" CHECK("__new_runs"."kind" IN ('csv_import', 'demo_seed', 'discovery', 'enrichment', 'qualification', 'drafting', 'sending', 'inbound')),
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
CREATE TRIGGER `inbound_leads_guard_insert` BEFORE INSERT ON `inbound_leads`
WHEN NEW.status <> 'received' OR NEW.enrichment_status <> 'pending' OR NEW.brief_text IS NOT NULL OR NEW.notification_status IS NOT NULL
BEGIN
  SELECT RAISE(ABORT, 'inbound leads must be saved as received first');
END;
--> statement-breakpoint
CREATE TRIGGER `inbound_leads_guard_update` BEFORE UPDATE ON `inbound_leads`
WHEN NEW.email IS NOT OLD.email OR NEW.domain IS NOT OLD.domain OR NEW.received_at IS NOT OLD.received_at
  OR (OLD.suppression_flag = 1 AND NEW.suppression_flag = 0)
  OR (OLD.status IN ('routed', 'fallback_human', 'duplicate') AND (
    NEW.status IS NOT OLD.status OR NEW.brief_text IS NOT OLD.brief_text OR NEW.route_bucket IS NOT OLD.route_bucket
    OR NEW.assigned_owner IS NOT OLD.assigned_owner OR NEW.fallback_reason IS NOT OLD.fallback_reason))
  OR (OLD.notification_status IS NOT NULL AND NEW.notification_status IS NOT OLD.notification_status)
BEGIN
  SELECT RAISE(ABORT, 'invalid inbound lead transition');
END;
--> statement-breakpoint
CREATE TRIGGER `inbound_leads_no_delete` BEFORE DELETE ON `inbound_leads`
BEGIN
  SELECT RAISE(ABORT, 'inbound leads are never deleted');
END;
