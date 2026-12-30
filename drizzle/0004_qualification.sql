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
	CONSTRAINT "events_entity_type_valid" CHECK("__new_events"."entity_type" IN ('account', 'person', 'signal', 'opportunity', 'suppression', 'run', 'export', 'brain')),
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
	CONSTRAINT "runs_kind_valid" CHECK("__new_runs"."kind" IN ('csv_import', 'demo_seed', 'discovery', 'enrichment', 'qualification')),
	CONSTRAINT "runs_status_valid" CHECK("__new_runs"."status" IN ('running', 'completed', 'failed')),
	CONSTRAINT "runs_started_at_utc" CHECK("__new_runs"."started_at" GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9].[0-9][0-9][0-9]Z'),
	CONSTRAINT "runs_ended_at_utc" CHECK("__new_runs"."ended_at" IS NULL OR "__new_runs"."ended_at" GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9].[0-9][0-9][0-9]Z'),
	CONSTRAINT "runs_counts_non_negative" CHECK("__new_runs"."created_count" >= 0 AND "__new_runs"."duplicate_count" >= 0 AND "__new_runs"."rejected_count" >= 0 AND "__new_runs"."suppressed_count" >= 0)
);
--> statement-breakpoint
INSERT INTO `__new_runs`("id", "kind", "status", "started_at", "ended_at", "created_count", "duplicate_count", "rejected_count", "suppressed_count") SELECT "id", "kind", "status", "started_at", "ended_at", "created_count", "duplicate_count", "rejected_count", "suppressed_count" FROM `runs`;--> statement-breakpoint
DROP TABLE `runs`;--> statement-breakpoint
ALTER TABLE `__new_runs` RENAME TO `runs`;--> statement-breakpoint
ALTER TABLE `accounts` ADD `qualification_status` text;--> statement-breakpoint
ALTER TABLE `accounts` ADD `qualification_score` integer;--> statement-breakpoint
ALTER TABLE `accounts` ADD `qualification_reasons_json` text;--> statement-breakpoint
ALTER TABLE `accounts` ADD `qualified_at` text;
--> statement-breakpoint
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
CREATE TRIGGER `accounts_qualification_guard` BEFORE UPDATE OF `qualification_status`, `qualification_score`, `qualification_reasons_json`, `qualified_at` ON `accounts`
BEGIN
  SELECT RAISE(ABORT, 'invalid qualification_status')
  WHERE NEW.`qualification_status` IS NULL OR NEW.`qualification_status` NOT IN ('shortlisted', 'hold', 'disqualified', 'suppressed');
  SELECT RAISE(ABORT, 'qualification_score out of range')
  WHERE NEW.`qualification_score` NOT BETWEEN 0 AND 100;
  SELECT RAISE(ABORT, 'shortlisted account needs a score')
  WHERE NEW.`qualification_status` = 'shortlisted' AND NEW.`qualification_score` IS NULL;
  SELECT RAISE(ABORT, 'invalid qualification_reasons_json')
  WHERE NEW.`qualification_reasons_json` IS NULL OR NOT json_valid(NEW.`qualification_reasons_json`);
  SELECT RAISE(ABORT, 'invalid qualified_at')
  WHERE NEW.`qualified_at` IS NULL OR NEW.`qualified_at` NOT GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9].[0-9][0-9][0-9]Z';
END;