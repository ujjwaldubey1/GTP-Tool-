CREATE TABLE `approvals` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`draft_id` integer NOT NULL,
	`decision` text NOT NULL,
	`approver_name` text NOT NULL,
	`reason` text,
	`edited_subject` text,
	`edited_body` text,
	`decided_at` text NOT NULL,
	FOREIGN KEY (`draft_id`) REFERENCES `drafts`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "approvals_decision_valid" CHECK("approvals"."decision" IN ('approved', 'rejected')),
	CONSTRAINT "approvals_approver_named" CHECK(length(trim("approvals"."approver_name")) >= 2 AND lower(trim("approvals"."approver_name")) NOT IN ('operator', 'cli', 'system', 'agent', 'auto', 'unknown', 'admin', 'bot', 'ai')),
	CONSTRAINT "approvals_reason_present" CHECK("approvals"."decision" = 'approved' OR ("approvals"."reason" IS NOT NULL AND length(trim("approvals"."reason")) > 0)),
	CONSTRAINT "approvals_edits_valid" CHECK(("approvals"."edited_subject" IS NULL OR length(trim("approvals"."edited_subject")) > 0) AND ("approvals"."edited_body" IS NULL OR length(trim("approvals"."edited_body")) > 0)),
	CONSTRAINT "approvals_decided_at_utc" CHECK("approvals"."decided_at" GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9].[0-9][0-9][0-9]Z')
);
--> statement-breakpoint
CREATE UNIQUE INDEX `approvals_draft_unique` ON `approvals` (`draft_id`);--> statement-breakpoint
CREATE TABLE `replies` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`send_id` integer NOT NULL,
	`account_id` integer NOT NULL,
	`person_id` integer NOT NULL,
	`outcome` text NOT NULL,
	`notes` text,
	`received_at` text NOT NULL,
	`logged_at` text NOT NULL,
	FOREIGN KEY (`send_id`) REFERENCES `sends`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`account_id`) REFERENCES `accounts`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`person_id`) REFERENCES `people`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "replies_outcome_valid" CHECK("replies"."outcome" IN ('positive_meeting', 'interested', 'neutral', 'not_interested', 'opt_out', 'hard_bounce')),
	CONSTRAINT "replies_received_at_utc" CHECK("replies"."received_at" GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9].[0-9][0-9][0-9]Z'),
	CONSTRAINT "replies_logged_at_utc" CHECK("replies"."logged_at" GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9].[0-9][0-9][0-9]Z')
);
--> statement-breakpoint
CREATE INDEX `replies_send_idx` ON `replies` (`send_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `replies_terminal_unique` ON `replies` (`send_id`,`outcome`) WHERE "replies"."outcome" IN ('opt_out', 'hard_bounce');--> statement-breakpoint
CREATE TABLE `sends` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`draft_id` integer NOT NULL,
	`run_id` integer NOT NULL,
	`provider_name` text NOT NULL,
	`mode` text NOT NULL,
	`recipient_email` text NOT NULL,
	`subject` text NOT NULL,
	`final_body` text NOT NULL,
	`provider_message_id` text,
	`status` text NOT NULL,
	`error_message` text,
	`sent_at` text NOT NULL,
	FOREIGN KEY (`draft_id`) REFERENCES `drafts`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`run_id`) REFERENCES `runs`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "sends_mode_valid" CHECK("sends"."mode" IN ('dry_run', 'live')),
	CONSTRAINT "sends_status_valid" CHECK("sends"."status" IN ('sent', 'dry_run_logged', 'failed')),
	CONSTRAINT "sends_status_consistent" CHECK(("sends"."status" = 'failed' AND "sends"."error_message" IS NOT NULL AND length(trim("sends"."error_message")) > 0)
        OR ("sends"."status" = 'dry_run_logged' AND "sends"."mode" = 'dry_run' AND "sends"."error_message" IS NULL)
        OR ("sends"."status" = 'sent' AND "sends"."mode" = 'live' AND "sends"."error_message" IS NULL AND "sends"."provider_message_id" IS NOT NULL)),
	CONSTRAINT "sends_provider_present" CHECK(length(trim("sends"."provider_name")) > 0),
	CONSTRAINT "sends_recipient_normalized" CHECK("sends"."recipient_email" = lower("sends"."recipient_email") AND "sends"."recipient_email" LIKE '_%@_%._%'),
	CONSTRAINT "sends_subject_present" CHECK(length(trim("sends"."subject")) > 0),
	CONSTRAINT "sends_unsubscribe_present" CHECK(instr("sends"."final_body", 'Reply ''stop'' anytime and I won''t follow up.') > 0),
	CONSTRAINT "sends_sent_at_utc" CHECK("sends"."sent_at" GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9].[0-9][0-9][0-9]Z')
);
--> statement-breakpoint
CREATE UNIQUE INDEX `sends_draft_unique` ON `sends` (`draft_id`);--> statement-breakpoint
CREATE INDEX `sends_sent_at_idx` ON `sends` (`sent_at`);--> statement-breakpoint
PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_drafts` (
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
	CONSTRAINT "drafts_status_valid" CHECK("__new_drafts"."status" IN ('pending_review', 'approved', 'rejected', 'sent', 'dropped')),
	CONSTRAINT "drafts_provider_present" CHECK(length(trim("__new_drafts"."provider_name")) > 0 AND length(trim("__new_drafts"."model_name")) > 0),
	CONSTRAINT "drafts_counts_valid" CHECK(("__new_drafts"."word_count" IS NULL OR "__new_drafts"."word_count" >= 0) AND ("__new_drafts"."sentence_count" IS NULL OR "__new_drafts"."sentence_count" >= 0)),
	CONSTRAINT "drafts_signal_url_valid" CHECK("__new_drafts"."cited_signal_url" IS NULL OR ("__new_drafts"."cited_signal_url" LIKE 'http://_%' OR "__new_drafts"."cited_signal_url" LIKE 'https://_%')),
	CONSTRAINT "drafts_proof_url_valid" CHECK("__new_drafts"."cited_proof_url" IS NULL OR ("__new_drafts"."cited_proof_url" LIKE 'http://_%' OR "__new_drafts"."cited_proof_url" LIKE 'https://_%')),
	CONSTRAINT "drafts_brief_json" CHECK("__new_drafts"."research_brief_json" IS NULL OR json_valid("__new_drafts"."research_brief_json")),
	CONSTRAINT "drafts_checks_json" CHECK("__new_drafts"."validator_checks_json" IS NULL OR json_valid("__new_drafts"."validator_checks_json")),
	CONSTRAINT "drafts_created_at_utc" CHECK("__new_drafts"."created_at" GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9].[0-9][0-9][0-9]Z'),
	CONSTRAINT "drafts_status_consistent" CHECK(("__new_drafts"."status" = 'dropped' AND "__new_drafts"."drop_reason" IS NOT NULL AND length(trim("__new_drafts"."drop_reason")) > 0)
        OR ("__new_drafts"."status" IN ('pending_review', 'approved', 'rejected', 'sent') AND "__new_drafts"."drop_reason" IS NULL
          AND "__new_drafts"."opportunity_id" IS NOT NULL AND "__new_drafts"."person_id" IS NOT NULL AND "__new_drafts"."signal_id" IS NOT NULL
          AND "__new_drafts"."subject" IS NOT NULL AND length(trim("__new_drafts"."subject")) > 0 AND "__new_drafts"."body" IS NOT NULL AND length(trim("__new_drafts"."body")) > 0
          AND "__new_drafts"."word_count" IS NOT NULL AND "__new_drafts"."word_count" BETWEEN 1 AND 54
          AND "__new_drafts"."sentence_count" IS NOT NULL AND "__new_drafts"."sentence_count" BETWEEN 1 AND 3
          AND "__new_drafts"."cited_signal_url" IS NOT NULL AND "__new_drafts"."cited_proof_url" IS NOT NULL
          AND "__new_drafts"."research_brief_json" IS NOT NULL AND "__new_drafts"."validator_checks_json" IS NOT NULL))
);
--> statement-breakpoint
INSERT INTO `__new_drafts`("id", "run_id", "opportunity_id", "account_id", "person_id", "signal_id", "status", "subject", "body", "word_count", "sentence_count", "cited_signal_url", "cited_proof_url", "research_brief_json", "validator_checks_json", "drop_reason", "provider_name", "model_name", "created_at") SELECT "id", "run_id", "opportunity_id", "account_id", "person_id", "signal_id", "status", "subject", "body", "word_count", "sentence_count", "cited_signal_url", "cited_proof_url", "research_brief_json", "validator_checks_json", "drop_reason", "provider_name", "model_name", "created_at" FROM `drafts`;--> statement-breakpoint
DROP TABLE `drafts`;--> statement-breakpoint
ALTER TABLE `__new_drafts` RENAME TO `drafts`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE UNIQUE INDEX `drafts_active_opportunity_unique` ON `drafts` (`opportunity_id`) WHERE "drafts"."status" <> 'dropped';--> statement-breakpoint
CREATE INDEX `drafts_status_idx` ON `drafts` (`status`);--> statement-breakpoint
CREATE INDEX `drafts_run_idx` ON `drafts` (`run_id`);--> statement-breakpoint
CREATE INDEX `drafts_account_idx` ON `drafts` (`account_id`);--> statement-breakpoint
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
	CONSTRAINT "events_entity_type_valid" CHECK("__new_events"."entity_type" IN ('account', 'person', 'signal', 'opportunity', 'suppression', 'run', 'export', 'brain', 'draft', 'approval', 'send', 'reply')),
	CONSTRAINT "events_outcome_valid" CHECK("__new_events"."outcome" IN ('created', 'updated', 'duplicate', 'suppressed', 'rejected', 'held', 'failed', 'started', 'completed')),
	CONSTRAINT "events_action_present" CHECK(length(trim("__new_events"."action")) > 0),
	CONSTRAINT "events_actor_present" CHECK(length(trim("__new_events"."actor")) > 0),
	CONSTRAINT "events_details_json" CHECK(json_valid("__new_events"."details"))
);
--> statement-breakpoint
INSERT INTO `__new_events`("id", "timestamp", "run_id", "entity_type", "entity_id", "action", "outcome", "actor", "details") SELECT "id", "timestamp", "run_id", "entity_type", "entity_id", "action", "outcome", "actor", "details" FROM `events`;--> statement-breakpoint
DROP TABLE `events`;--> statement-breakpoint
ALTER TABLE `__new_events` RENAME TO `events`;--> statement-breakpoint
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
	CONSTRAINT "runs_kind_valid" CHECK("__new_runs"."kind" IN ('csv_import', 'demo_seed', 'discovery', 'enrichment', 'qualification', 'drafting', 'sending')),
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
  SELECT RAISE(ABORT, 'new drafts must be pending_review or dropped')
  WHERE NEW.`status` NOT IN ('pending_review', 'dropped');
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
--> statement-breakpoint
CREATE TRIGGER `drafts_guard_update` BEFORE UPDATE ON `drafts`
BEGIN
  SELECT RAISE(ABORT, 'invalid draft status transition')
  WHERE NOT (
    (OLD.`status` = 'pending_review' AND NEW.`status` IN ('approved', 'rejected'))
    OR (OLD.`status` = 'approved' AND NEW.`status` = 'sent')
  );
  SELECT RAISE(ABORT, 'draft content is immutable')
  WHERE NEW.`run_id` IS NOT OLD.`run_id` OR NEW.`opportunity_id` IS NOT OLD.`opportunity_id`
    OR NEW.`account_id` IS NOT OLD.`account_id` OR NEW.`person_id` IS NOT OLD.`person_id`
    OR NEW.`signal_id` IS NOT OLD.`signal_id` OR NEW.`subject` IS NOT OLD.`subject` OR NEW.`body` IS NOT OLD.`body`
    OR NEW.`cited_signal_url` IS NOT OLD.`cited_signal_url` OR NEW.`cited_proof_url` IS NOT OLD.`cited_proof_url`
    OR NEW.`research_brief_json` IS NOT OLD.`research_brief_json` OR NEW.`drop_reason` IS NOT OLD.`drop_reason`;
  SELECT RAISE(ABORT, 'draft decision needs a matching approval')
  WHERE NEW.`status` IN ('approved', 'rejected')
    AND NOT EXISTS (SELECT 1 FROM `approvals` a WHERE a.`draft_id` = NEW.`id` AND a.`decision` = NEW.`status`);
  SELECT RAISE(ABORT, 'sent draft needs a completed send')
  WHERE NEW.`status` = 'sent'
    AND NOT EXISTS (SELECT 1 FROM `sends` s WHERE s.`draft_id` = NEW.`id` AND s.`status` IN ('sent', 'dry_run_logged'));
END;
--> statement-breakpoint
CREATE TRIGGER `drafts_no_delete` BEFORE DELETE ON `drafts`
BEGIN
  SELECT RAISE(ABORT, 'drafts cannot be deleted');
END;
--> statement-breakpoint
CREATE TRIGGER `approvals_guard_insert` BEFORE INSERT ON `approvals`
BEGIN
  SELECT RAISE(ABORT, 'only pending_review drafts can be approved or rejected')
  WHERE (SELECT `status` FROM `drafts` WHERE `id` = NEW.`draft_id`) IS NOT 'pending_review';
END;
--> statement-breakpoint
CREATE TRIGGER `approvals_no_update` BEFORE UPDATE ON `approvals`
BEGIN
  SELECT RAISE(ABORT, 'approvals are append-only');
END;
--> statement-breakpoint
CREATE TRIGGER `approvals_no_delete` BEFORE DELETE ON `approvals`
BEGIN
  SELECT RAISE(ABORT, 'approvals are append-only');
END;
--> statement-breakpoint
CREATE TRIGGER `sends_guard_insert` BEFORE INSERT ON `sends`
BEGIN
  SELECT RAISE(ABORT, 'approval_required')
  WHERE NOT EXISTS (
    SELECT 1 FROM `drafts` d JOIN `approvals` a ON a.`draft_id` = d.`id`
    WHERE d.`id` = NEW.`draft_id` AND d.`status` = 'approved' AND a.`decision` = 'approved' AND length(trim(a.`approver_name`)) >= 2
  );
  SELECT RAISE(ABORT, 'send content differs from the approved draft')
  WHERE NOT EXISTS (
    SELECT 1 FROM `drafts` d JOIN `approvals` a ON a.`draft_id` = d.`id`
    WHERE d.`id` = NEW.`draft_id`
      AND NEW.`subject` = coalesce(a.`edited_subject`, d.`subject`)
      AND NEW.`final_body` = coalesce(a.`edited_body`, d.`body`) || char(10) || char(10) || 'Reply ''stop'' anytime and I won''t follow up.'
  );
  SELECT RAISE(ABORT, 'contact_not_eligible')
  WHERE NOT EXISTS (
    SELECT 1 FROM `drafts` d JOIN `people` p ON p.`id` = d.`person_id`
    WHERE d.`id` = NEW.`draft_id` AND p.`email` = NEW.`recipient_email` AND p.`email_verification_status` = 'valid'
  );
  SELECT RAISE(ABORT, 'suppressed')
  WHERE EXISTS (
    SELECT 1 FROM `drafts` d
    JOIN `accounts` acc ON acc.`id` = d.`account_id`
    JOIN `suppression` s ON (
      (s.`type` = 'email' AND s.`value` = NEW.`recipient_email`)
      OR (s.`type` = 'domain' AND (
        acc.`domain` = s.`value`
        OR substr(acc.`domain`, -length(s.`value`) - 1) = '.' || s.`value`
        OR substr(NEW.`recipient_email`, instr(NEW.`recipient_email`, '@') + 1) = s.`value`
        OR substr(NEW.`recipient_email`, -length(s.`value`) - 1) = '.' || s.`value`
      ))
    )
    WHERE d.`id` = NEW.`draft_id`
  );
  SELECT RAISE(ABORT, 'cap_reached')
  WHERE (SELECT count(*) FROM `sends` s WHERE substr(s.`sent_at`, 1, 10) = substr(NEW.`sent_at`, 1, 10)) >= 100;
END;
--> statement-breakpoint
CREATE TRIGGER `sends_guard_update` BEFORE UPDATE ON `sends`
BEGIN
  SELECT RAISE(ABORT, 'sends can only be finalized once')
  WHERE OLD.`mode` <> 'live' OR OLD.`status` <> 'failed' OR OLD.`error_message` <> 'send in progress'
    OR NEW.`draft_id` IS NOT OLD.`draft_id` OR NEW.`run_id` IS NOT OLD.`run_id` OR NEW.`mode` IS NOT OLD.`mode`
    OR NEW.`provider_name` IS NOT OLD.`provider_name` OR NEW.`recipient_email` IS NOT OLD.`recipient_email`
    OR NEW.`subject` IS NOT OLD.`subject` OR NEW.`final_body` IS NOT OLD.`final_body`;
END;
--> statement-breakpoint
CREATE TRIGGER `sends_no_delete` BEFORE DELETE ON `sends`
BEGIN
  SELECT RAISE(ABORT, 'sends cannot be deleted');
END;
--> statement-breakpoint
CREATE TRIGGER `replies_guard_insert` BEFORE INSERT ON `replies`
BEGIN
  SELECT RAISE(ABORT, 'reply does not match a completed send')
  WHERE NOT EXISTS (
    SELECT 1 FROM `sends` s JOIN `drafts` d ON d.`id` = s.`draft_id`
    WHERE s.`id` = NEW.`send_id` AND s.`status` IN ('sent', 'dry_run_logged')
      AND d.`account_id` = NEW.`account_id` AND d.`person_id` = NEW.`person_id`
  );
END;
--> statement-breakpoint
CREATE TRIGGER `replies_no_update` BEFORE UPDATE ON `replies`
BEGIN
  SELECT RAISE(ABORT, 'replies are append-only');
END;
--> statement-breakpoint
CREATE TRIGGER `replies_no_delete` BEFORE DELETE ON `replies`
BEGIN
  SELECT RAISE(ABORT, 'replies are append-only');
END;
--> statement-breakpoint
DROP TRIGGER `people_keep_valid_email`;
--> statement-breakpoint
CREATE TRIGGER `people_keep_valid_email` BEFORE UPDATE ON `people`
WHEN OLD.`email_verification_status` = 'valid'
  AND (NEW.`email` IS NOT OLD.`email` OR NEW.`email_verification_status` <> 'valid')
  AND NOT (
    NEW.`email` IS OLD.`email` AND NEW.`email_verification_status` = 'invalid'
    AND EXISTS (
      SELECT 1 FROM `replies` r JOIN `sends` s ON s.`id` = r.`send_id`
      WHERE r.`person_id` = OLD.`id` AND r.`outcome` = 'hard_bounce' AND s.`recipient_email` = OLD.`email`
    )
  )
BEGIN
  SELECT RAISE(ABORT, 'verified valid email cannot be overwritten');
END;
