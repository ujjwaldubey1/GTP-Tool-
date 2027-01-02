CREATE TABLE `workspace_send_settings` (
	`workspace_id` text PRIMARY KEY NOT NULL,
	`auto_send_enabled` integer DEFAULT 0 NOT NULL,
	`timezone` text DEFAULT 'UTC' NOT NULL,
	`send_window_start_hour` integer DEFAULT 9 NOT NULL,
	`send_window_end_hour` integer DEFAULT 17 NOT NULL,
	`weekdays_only` integer DEFAULT 1 NOT NULL,
	`min_gap_seconds` integer DEFAULT 180 NOT NULL,
	`max_sends_per_day` integer DEFAULT 20 NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`workspace_id`) REFERENCES `workspaces`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "workspace_send_settings_auto_send_bool" CHECK("workspace_send_settings"."auto_send_enabled" IN (0, 1)),
	CONSTRAINT "workspace_send_settings_timezone_present" CHECK(length(trim("workspace_send_settings"."timezone")) > 0),
	CONSTRAINT "workspace_send_settings_start_hour" CHECK("workspace_send_settings"."send_window_start_hour" BETWEEN 0 AND 23),
	CONSTRAINT "workspace_send_settings_end_hour" CHECK("workspace_send_settings"."send_window_end_hour" BETWEEN 1 AND 24),
	CONSTRAINT "workspace_send_settings_window_order" CHECK("workspace_send_settings"."send_window_start_hour" < "workspace_send_settings"."send_window_end_hour"),
	CONSTRAINT "workspace_send_settings_weekdays_bool" CHECK("workspace_send_settings"."weekdays_only" IN (0, 1)),
	CONSTRAINT "workspace_send_settings_min_gap" CHECK("workspace_send_settings"."min_gap_seconds" BETWEEN 0 AND 86400),
	CONSTRAINT "workspace_send_settings_daily_cap" CHECK("workspace_send_settings"."max_sends_per_day" BETWEEN 1 AND 100),
	CONSTRAINT "workspace_send_settings_updated_at_utc" CHECK("workspace_send_settings"."updated_at" GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9].[0-9][0-9][0-9]Z')
);
--> statement-breakpoint
CREATE TABLE `sequences` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`workspace_id` text DEFAULT 'default' NOT NULL,
	`draft_id` integer NOT NULL,
	`account_id` integer NOT NULL,
	`person_id` integer NOT NULL,
	`status` text NOT NULL,
	`approver_name` text NOT NULL,
	`approved_at` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`workspace_id`) REFERENCES `workspaces`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`draft_id`) REFERENCES `drafts`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`account_id`) REFERENCES `accounts`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`person_id`) REFERENCES `people`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "sequences_status_valid" CHECK("sequences"."status" IN ('active', 'paused', 'completed', 'canceled_on_reply', 'canceled_on_bounce', 'canceled_on_suppression', 'canceled_manual')),
	CONSTRAINT "sequences_approver_named" CHECK(length(trim("sequences"."approver_name")) >= 2 AND lower(trim("sequences"."approver_name")) NOT IN ('operator', 'cli', 'system', 'agent', 'auto', 'unknown', 'admin', 'bot', 'ai')),
	CONSTRAINT "sequences_approved_at_utc" CHECK("sequences"."approved_at" GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9].[0-9][0-9][0-9]Z'),
	CONSTRAINT "sequences_created_at_utc" CHECK("sequences"."created_at" GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9].[0-9][0-9][0-9]Z'),
	CONSTRAINT "sequences_updated_at_utc" CHECK("sequences"."updated_at" GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9].[0-9][0-9][0-9]Z')
);
--> statement-breakpoint
CREATE UNIQUE INDEX `sequences_draft_unique` ON `sequences` (`draft_id`);
--> statement-breakpoint
CREATE INDEX `sequences_workspace_status_idx` ON `sequences` (`workspace_id`,`status`);
--> statement-breakpoint
CREATE INDEX `sequences_person_idx` ON `sequences` (`workspace_id`,`person_id`);
--> statement-breakpoint
CREATE TABLE `sequence_steps` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`sequence_id` integer NOT NULL,
	`workspace_id` text DEFAULT 'default' NOT NULL,
	`step_number` integer NOT NULL,
	`delay_days` integer NOT NULL,
	`subject` text NOT NULL,
	`body` text NOT NULL,
	`scheduled_for` text NOT NULL,
	`status` text NOT NULL,
	`send_id` integer,
	`sent_at` text,
	`created_at` text NOT NULL,
	FOREIGN KEY (`sequence_id`) REFERENCES `sequences`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`workspace_id`) REFERENCES `workspaces`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`send_id`) REFERENCES `sends`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "sequence_steps_number_valid" CHECK("sequence_steps"."step_number" IN (1, 2, 3)),
	CONSTRAINT "sequence_steps_delay_valid" CHECK("sequence_steps"."delay_days" BETWEEN 0 AND 30),
	CONSTRAINT "sequence_steps_subject_present" CHECK(length(trim("sequence_steps"."subject")) > 0),
	CONSTRAINT "sequence_steps_body_present" CHECK(length(trim("sequence_steps"."body")) > 0),
	CONSTRAINT "sequence_steps_status_valid" CHECK("sequence_steps"."status" IN ('scheduled', 'sent', 'dry_run_logged', 'failed', 'canceled_on_reply', 'canceled_on_bounce', 'canceled_on_suppression', 'canceled_manual')),
	CONSTRAINT "sequence_steps_scheduled_for_utc" CHECK("sequence_steps"."scheduled_for" GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9].[0-9][0-9][0-9]Z'),
	CONSTRAINT "sequence_steps_sent_at_utc" CHECK("sequence_steps"."sent_at" IS NULL OR "sequence_steps"."sent_at" GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9].[0-9][0-9][0-9]Z'),
	CONSTRAINT "sequence_steps_created_at_utc" CHECK("sequence_steps"."created_at" GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9].[0-9][0-9][0-9]Z'),
	CONSTRAINT "sequence_steps_sent_consistent" CHECK(("sequence_steps"."status" IN ('sent', 'dry_run_logged') AND "sequence_steps"."send_id" IS NOT NULL AND "sequence_steps"."sent_at" IS NOT NULL) OR ("sequence_steps"."status" NOT IN ('sent', 'dry_run_logged') AND "sequence_steps"."sent_at" IS NULL))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `sequence_steps_sequence_number_unique` ON `sequence_steps` (`sequence_id`,`step_number`);
--> statement-breakpoint
CREATE INDEX `sequence_steps_due_idx` ON `sequence_steps` (`workspace_id`,`status`,`scheduled_for`);
--> statement-breakpoint
ALTER TABLE `sends` ADD `sequence_step_id` integer REFERENCES `sequence_steps`(`id`);
--> statement-breakpoint
DROP INDEX IF EXISTS `sends_draft_unique`;
--> statement-breakpoint
CREATE UNIQUE INDEX `sends_draft_legacy_unique` ON `sends` (`draft_id`) WHERE `sequence_step_id` IS NULL;
--> statement-breakpoint
CREATE UNIQUE INDEX `sends_sequence_step_unique` ON `sends` (`sequence_step_id`) WHERE `sequence_step_id` IS NOT NULL;
--> statement-breakpoint
DROP TRIGGER IF EXISTS `sends_guard_insert`;
--> statement-breakpoint
DROP TRIGGER IF EXISTS `sends_guard_update`;
--> statement-breakpoint
CREATE TRIGGER `sends_guard_insert` BEFORE INSERT ON `sends`
BEGIN
  SELECT RAISE(ABORT, 'approval_required')
  WHERE NEW.`sequence_step_id` IS NULL AND NOT EXISTS (
    SELECT 1 FROM `drafts` d JOIN `approvals` a ON a.`draft_id` = d.`id`
    WHERE d.`id` = NEW.`draft_id` AND d.`status` = 'approved' AND a.`decision` = 'approved' AND length(trim(a.`approver_name`)) >= 2
  );
  SELECT RAISE(ABORT, 'send content differs from the approved draft')
  WHERE NEW.`sequence_step_id` IS NULL AND NOT EXISTS (
    SELECT 1 FROM `drafts` d JOIN `approvals` a ON a.`draft_id` = d.`id`
    WHERE d.`id` = NEW.`draft_id`
      AND NEW.`subject` = coalesce(a.`edited_subject`, d.`subject`)
      AND NEW.`final_body` = coalesce(a.`edited_body`, d.`body`) || char(10) || char(10) || 'Reply ''stop'' anytime and I won''t follow up.'
  );
  SELECT RAISE(ABORT, 'approval_required')
  WHERE NEW.`sequence_step_id` IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM `sequence_steps` st
    JOIN `sequences` seq ON seq.`id` = st.`sequence_id`
    JOIN `drafts` d ON d.`id` = seq.`draft_id`
    WHERE st.`id` = NEW.`sequence_step_id`
      AND seq.`draft_id` = NEW.`draft_id`
      AND seq.`workspace_id` = NEW.`workspace_id`
      AND seq.`status` = 'active'
      AND st.`status` = 'scheduled'
      AND length(trim(seq.`approver_name`)) >= 2
      AND NEW.`subject` = st.`subject`
      AND NEW.`final_body` = st.`body` || char(10) || char(10) || 'Reply ''stop'' anytime and I won''t follow up.'
      AND (
        (st.`step_number` = 1 AND d.`status` = 'approved')
        OR (st.`step_number` > 1 AND d.`status` = 'sent'
          AND EXISTS (
            SELECT 1 FROM `sequence_steps` prev
            WHERE prev.`sequence_id` = st.`sequence_id` AND prev.`step_number` = st.`step_number` - 1
              AND prev.`status` IN ('sent', 'dry_run_logged')
          ))
      )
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
    OR NEW.`subject` IS NOT OLD.`subject` OR NEW.`final_body` IS NOT OLD.`final_body`
    OR NEW.`sequence_step_id` IS NOT OLD.`sequence_step_id`;
END;
--> statement-breakpoint
CREATE TRIGGER `sequences_guard_insert` BEFORE INSERT ON `sequences`
BEGIN
  SELECT RAISE(ABORT, 'sequence needs a named approval')
  WHERE NOT EXISTS (
    SELECT 1 FROM `drafts` d JOIN `approvals` a ON a.`draft_id` = d.`id`
    WHERE d.`id` = NEW.`draft_id` AND d.`status` IN ('approved', 'sent') AND a.`decision` = 'approved'
      AND a.`approver_name` = NEW.`approver_name`
  );
END;
--> statement-breakpoint
CREATE TRIGGER `sequences_no_delete` BEFORE DELETE ON `sequences`
BEGIN
  SELECT RAISE(ABORT, 'sequences cannot be deleted');
END;
--> statement-breakpoint
CREATE TRIGGER `sequence_steps_guard_insert` BEFORE INSERT ON `sequence_steps`
BEGIN
  SELECT RAISE(ABORT, 'sequence step needs an active named sequence')
  WHERE NOT EXISTS (
    SELECT 1 FROM `sequences` seq
    WHERE seq.`id` = NEW.`sequence_id` AND seq.`workspace_id` = NEW.`workspace_id`
      AND seq.`status` = 'active' AND length(trim(seq.`approver_name`)) >= 2
  );
  SELECT RAISE(ABORT, 'follow-up subject must stay on the same thread')
  WHERE NEW.`step_number` > 1 AND NEW.`subject` NOT LIKE 'Re: %' AND NEW.`subject` NOT LIKE 're: %';
END;
--> statement-breakpoint
CREATE TRIGGER `sequence_steps_no_delete` BEFORE DELETE ON `sequence_steps`
BEGIN
  SELECT RAISE(ABORT, 'sequence steps cannot be deleted');
END;
