CREATE TABLE `drafts` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`run_id` integer NOT NULL,
	`opportunity_id` integer,
	`account_id` integer NOT NULL,
	`person_id` integer,
	`signal_id` integer,
	`status` text NOT NULL,
	`subject` text,
	`body` text,
	`word_count` integer,
	`sentence_count` integer,
	`cited_signal_url` text,
	`cited_proof_url` text,
	`research_brief_json` text,
	`validator_checks_json` text,
	`drop_reason` text,
	`provider_name` text NOT NULL,
	`model_name` text NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`run_id`) REFERENCES `runs`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`opportunity_id`) REFERENCES `outreach_opportunities`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`account_id`) REFERENCES `accounts`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`person_id`) REFERENCES `people`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`signal_id`) REFERENCES `signals`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "drafts_status_valid" CHECK("drafts"."status" IN ('pending_review', 'dropped')),
	CONSTRAINT "drafts_provider_present" CHECK(length(trim("drafts"."provider_name")) > 0 AND length(trim("drafts"."model_name")) > 0),
	CONSTRAINT "drafts_counts_valid" CHECK(("drafts"."word_count" IS NULL OR "drafts"."word_count" >= 0) AND ("drafts"."sentence_count" IS NULL OR "drafts"."sentence_count" >= 0)),
	CONSTRAINT "drafts_signal_url_valid" CHECK("drafts"."cited_signal_url" IS NULL OR ("drafts"."cited_signal_url" LIKE 'http://_%' OR "drafts"."cited_signal_url" LIKE 'https://_%')),
	CONSTRAINT "drafts_proof_url_valid" CHECK("drafts"."cited_proof_url" IS NULL OR ("drafts"."cited_proof_url" LIKE 'http://_%' OR "drafts"."cited_proof_url" LIKE 'https://_%')),
	CONSTRAINT "drafts_brief_json" CHECK("drafts"."research_brief_json" IS NULL OR json_valid("drafts"."research_brief_json")),
	CONSTRAINT "drafts_checks_json" CHECK("drafts"."validator_checks_json" IS NULL OR json_valid("drafts"."validator_checks_json")),
	CONSTRAINT "drafts_created_at_utc" CHECK("drafts"."created_at" GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9].[0-9][0-9][0-9]Z'),
	CONSTRAINT "drafts_status_consistent" CHECK(("drafts"."status" = 'dropped' AND "drafts"."drop_reason" IS NOT NULL AND length(trim("drafts"."drop_reason")) > 0)
        OR ("drafts"."status" = 'pending_review' AND "drafts"."drop_reason" IS NULL
          AND "drafts"."opportunity_id" IS NOT NULL AND "drafts"."person_id" IS NOT NULL AND "drafts"."signal_id" IS NOT NULL
          AND "drafts"."subject" IS NOT NULL AND length(trim("drafts"."subject")) > 0 AND "drafts"."body" IS NOT NULL AND length(trim("drafts"."body")) > 0
          AND "drafts"."word_count" IS NOT NULL AND "drafts"."word_count" BETWEEN 1 AND 54
          AND "drafts"."sentence_count" IS NOT NULL AND "drafts"."sentence_count" BETWEEN 1 AND 3
          AND "drafts"."cited_signal_url" IS NOT NULL AND "drafts"."cited_proof_url" IS NOT NULL
          AND "drafts"."research_brief_json" IS NOT NULL AND "drafts"."validator_checks_json" IS NOT NULL))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `drafts_active_opportunity_unique` ON `drafts` (`opportunity_id`) WHERE "drafts"."status" <> 'dropped';--> statement-breakpoint
CREATE INDEX `drafts_status_idx` ON `drafts` (`status`);--> statement-breakpoint
CREATE INDEX `drafts_run_idx` ON `drafts` (`run_id`);--> statement-breakpoint
CREATE INDEX `drafts_account_idx` ON `drafts` (`account_id`);--> statement-breakpoint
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
	CONSTRAINT "events_entity_type_valid" CHECK("__new_events"."entity_type" IN ('account', 'person', 'signal', 'opportunity', 'suppression', 'run', 'export', 'brain', 'draft')),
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
	CONSTRAINT "runs_kind_valid" CHECK("__new_runs"."kind" IN ('csv_import', 'demo_seed', 'discovery', 'enrichment', 'qualification', 'drafting')),
	CONSTRAINT "runs_status_valid" CHECK("__new_runs"."status" IN ('running', 'completed', 'failed')),
	CONSTRAINT "runs_started_at_utc" CHECK("__new_runs"."started_at" GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9].[0-9][0-9][0-9]Z'),
	CONSTRAINT "runs_ended_at_utc" CHECK("__new_runs"."ended_at" IS NULL OR "__new_runs"."ended_at" GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9].[0-9][0-9][0-9]Z'),
	CONSTRAINT "runs_counts_non_negative" CHECK("__new_runs"."created_count" >= 0 AND "__new_runs"."duplicate_count" >= 0 AND "__new_runs"."rejected_count" >= 0 AND "__new_runs"."suppressed_count" >= 0)
);
--> statement-breakpoint
INSERT INTO `__new_runs`("id", "kind", "status", "started_at", "ended_at", "created_count", "duplicate_count", "rejected_count", "suppressed_count") SELECT "id", "kind", "status", "started_at", "ended_at", "created_count", "duplicate_count", "rejected_count", "suppressed_count" FROM `runs`;--> statement-breakpoint
DROP TABLE `runs`;--> statement-breakpoint
ALTER TABLE `__new_runs` RENAME TO `runs`;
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
CREATE TRIGGER `drafts_guard_insert` BEFORE INSERT ON `drafts`
BEGIN
  SELECT RAISE(ABORT, 'draft person belongs to another account')
  WHERE NEW.`person_id` IS NOT NULL AND (SELECT `account_id` FROM `people` WHERE `id` = NEW.`person_id`) <> NEW.`account_id`;
  SELECT RAISE(ABORT, 'draft signal belongs to another account')
  WHERE NEW.`signal_id` IS NOT NULL AND (SELECT `account_id` FROM `signals` WHERE `id` = NEW.`signal_id`) <> NEW.`account_id`;
  SELECT RAISE(ABORT, 'draft does not match its opportunity')
  WHERE NEW.`opportunity_id` IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM `outreach_opportunities` o
    WHERE o.`id` = NEW.`opportunity_id` AND o.`person_id` = NEW.`person_id` AND o.`signal_id` = NEW.`signal_id`
      AND (NEW.`cited_signal_url` IS NULL OR o.`source_url` = NEW.`cited_signal_url`)
  );
  SELECT RAISE(ABORT, 'only shortlisted accounts can have pending drafts')
  WHERE NEW.`status` = 'pending_review' AND NOT EXISTS (
    SELECT 1 FROM `accounts` a WHERE a.`id` = NEW.`account_id` AND a.`qualification_status` = 'shortlisted' AND a.`status` IN ('new', 'qualified')
  );
  SELECT RAISE(ABORT, 'only verified valid emails can have pending drafts')
  WHERE NEW.`status` = 'pending_review' AND NOT EXISTS (
    SELECT 1 FROM `people` p WHERE p.`id` = NEW.`person_id` AND p.`email` IS NOT NULL AND p.`email_verification_status` = 'valid'
  );
  SELECT RAISE(ABORT, 'draft is suppressed')
  WHERE NEW.`status` = 'pending_review' AND EXISTS (
    SELECT 1 FROM `people` p
    JOIN `accounts` a ON a.`id` = p.`account_id`
    JOIN `suppression` s ON (
      (s.`type` = 'email' AND s.`value` = p.`email`)
      OR (s.`type` = 'domain' AND (
        a.`domain` = s.`value`
        OR substr(a.`domain`, -length(s.`value`) - 1) = '.' || s.`value`
        OR (p.`email` IS NOT NULL AND (
          substr(p.`email`, instr(p.`email`, '@') + 1) = s.`value`
          OR substr(p.`email`, -length(s.`value`) - 1) = '.' || s.`value`
        ))
      ))
    )
    WHERE p.`id` = NEW.`person_id`
  );
END;
