DROP TRIGGER IF EXISTS `drafts_guard_insert`;
--> statement-breakpoint
DROP TRIGGER IF EXISTS `drafts_guard_update`;
--> statement-breakpoint
DROP TRIGGER IF EXISTS `drafts_no_delete`;
--> statement-breakpoint
DROP TRIGGER IF EXISTS `approvals_guard_insert`;
--> statement-breakpoint
DROP TRIGGER IF EXISTS `sends_guard_insert`;
--> statement-breakpoint
DROP TRIGGER IF EXISTS `replies_guard_insert`;
--> statement-breakpoint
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
	`workspace_id` text DEFAULT 'default' NOT NULL,
	`style_preset` text DEFAULT 'direct_founder' NOT NULL,
	FOREIGN KEY (`run_id`) REFERENCES `runs`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`opportunity_id`) REFERENCES `outreach_opportunities`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`account_id`) REFERENCES `accounts`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`person_id`) REFERENCES `people`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`signal_id`) REFERENCES `signals`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`workspace_id`) REFERENCES `workspaces`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "drafts_status_valid" CHECK("__new_drafts"."status" IN ('pending_review', 'approved', 'rejected', 'sent', 'dropped')),
	CONSTRAINT "drafts_provider_present" CHECK(length(trim("__new_drafts"."provider_name")) > 0 AND length(trim("__new_drafts"."model_name")) > 0),
	CONSTRAINT "drafts_counts_valid" CHECK(("__new_drafts"."word_count" IS NULL OR "__new_drafts"."word_count" >= 0) AND ("__new_drafts"."sentence_count" IS NULL OR "__new_drafts"."sentence_count" >= 0)),
	CONSTRAINT "drafts_signal_url_valid" CHECK("__new_drafts"."cited_signal_url" IS NULL OR ("__new_drafts"."cited_signal_url" LIKE 'http://_%' OR "__new_drafts"."cited_signal_url" LIKE 'https://_%')),
	CONSTRAINT "drafts_proof_url_valid" CHECK("__new_drafts"."cited_proof_url" IS NULL OR ("__new_drafts"."cited_proof_url" LIKE 'http://_%' OR "__new_drafts"."cited_proof_url" LIKE 'https://_%')),
	CONSTRAINT "drafts_brief_json" CHECK("__new_drafts"."research_brief_json" IS NULL OR json_valid("__new_drafts"."research_brief_json")),
	CONSTRAINT "drafts_checks_json" CHECK("__new_drafts"."validator_checks_json" IS NULL OR json_valid("__new_drafts"."validator_checks_json")),
	CONSTRAINT "drafts_created_at_utc" CHECK("__new_drafts"."created_at" GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9].[0-9][0-9][0-9]Z'),
	CONSTRAINT "drafts_style_preset_valid" CHECK("__new_drafts"."style_preset" IN ('direct_founder', 'technical_peer', 'consultative_exec', 'short_punchy')),
	CONSTRAINT "drafts_status_consistent" CHECK(("__new_drafts"."status" = 'dropped' AND "__new_drafts"."drop_reason" IS NOT NULL AND length(trim("__new_drafts"."drop_reason")) > 0)
        OR ("__new_drafts"."status" IN ('pending_review', 'approved', 'rejected', 'sent') AND "__new_drafts"."drop_reason" IS NULL
          AND "__new_drafts"."opportunity_id" IS NOT NULL AND "__new_drafts"."person_id" IS NOT NULL AND "__new_drafts"."signal_id" IS NOT NULL
          AND "__new_drafts"."subject" IS NOT NULL AND length(trim("__new_drafts"."subject")) > 0 AND "__new_drafts"."body" IS NOT NULL AND length(trim("__new_drafts"."body")) > 0
          AND "__new_drafts"."word_count" IS NOT NULL AND "__new_drafts"."word_count" BETWEEN 1 AND 75
          AND "__new_drafts"."sentence_count" IS NOT NULL AND "__new_drafts"."sentence_count" BETWEEN 1 AND 4
          AND "__new_drafts"."cited_signal_url" IS NOT NULL AND "__new_drafts"."cited_proof_url" IS NOT NULL
          AND "__new_drafts"."research_brief_json" IS NOT NULL AND "__new_drafts"."validator_checks_json" IS NOT NULL))
);
--> statement-breakpoint
INSERT INTO `__new_drafts`("id", "run_id", "opportunity_id", "account_id", "person_id", "signal_id", "status", "subject", "body", "word_count", "sentence_count", "cited_signal_url", "cited_proof_url", "research_brief_json", "validator_checks_json", "drop_reason", "provider_name", "model_name", "created_at", "workspace_id", "style_preset") SELECT "id", "run_id", "opportunity_id", "account_id", "person_id", "signal_id", "status", "subject", "body", "word_count", "sentence_count", "cited_signal_url", "cited_proof_url", "research_brief_json", "validator_checks_json", "drop_reason", "provider_name", "model_name", "created_at", "workspace_id", 'direct_founder' FROM `drafts`;
--> statement-breakpoint
DROP TABLE `drafts`;
--> statement-breakpoint
ALTER TABLE `__new_drafts` RENAME TO `drafts`;
--> statement-breakpoint
CREATE UNIQUE INDEX `drafts_active_opportunity_unique` ON `drafts` (`opportunity_id`) WHERE "drafts"."status" <> 'dropped';
--> statement-breakpoint
CREATE INDEX `drafts_status_idx` ON `drafts` (`status`);
--> statement-breakpoint
CREATE INDEX `drafts_run_idx` ON `drafts` (`run_id`);
--> statement-breakpoint
CREATE INDEX `drafts_account_idx` ON `drafts` (`account_id`);
--> statement-breakpoint
CREATE INDEX `drafts_workspace_idx` ON `drafts` (`workspace_id`);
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
    OR NEW.`research_brief_json` IS NOT OLD.`research_brief_json` OR NEW.`drop_reason` IS NOT OLD.`drop_reason`
    OR NEW.`style_preset` IS NOT OLD.`style_preset`;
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
CREATE TABLE `workspace_voice_settings` (
	`workspace_id` text PRIMARY KEY NOT NULL,
	`active_preset` text DEFAULT 'direct_founder' NOT NULL,
	`cta_style` text DEFAULT 'question_only' NOT NULL,
	`lowercase_subject` integer DEFAULT 1 NOT NULL,
	`no_exclamation_marks` integer DEFAULT 1 NOT NULL,
	`max_words` integer DEFAULT 54 NOT NULL,
	`max_sentences` integer DEFAULT 3 NOT NULL,
	`custom_directives_json` text DEFAULT '[]' NOT NULL,
	`extra_banned_phrases_json` text DEFAULT '[]' NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`workspace_id`) REFERENCES `workspaces`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "workspace_voice_settings_preset_valid" CHECK("workspace_voice_settings"."active_preset" IN ('direct_founder', 'technical_peer', 'consultative_exec', 'short_punchy')),
	CONSTRAINT "workspace_voice_settings_cta_valid" CHECK("workspace_voice_settings"."cta_style" IN ('question_only', 'sample_offer', 'soft_interest')),
	CONSTRAINT "workspace_voice_settings_lowercase_bool" CHECK("workspace_voice_settings"."lowercase_subject" IN (0, 1)),
	CONSTRAINT "workspace_voice_settings_exclamation_bool" CHECK("workspace_voice_settings"."no_exclamation_marks" IN (0, 1)),
	CONSTRAINT "workspace_voice_settings_max_words" CHECK("workspace_voice_settings"."max_words" BETWEEN 1 AND 75),
	CONSTRAINT "workspace_voice_settings_max_sentences" CHECK("workspace_voice_settings"."max_sentences" BETWEEN 1 AND 4),
	CONSTRAINT "workspace_voice_settings_directives_json" CHECK(json_valid("workspace_voice_settings"."custom_directives_json")),
	CONSTRAINT "workspace_voice_settings_banned_json" CHECK(json_valid("workspace_voice_settings"."extra_banned_phrases_json")),
	CONSTRAINT "workspace_voice_settings_updated_at_utc" CHECK("workspace_voice_settings"."updated_at" GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9].[0-9][0-9][0-9]Z')
);
--> statement-breakpoint
CREATE TABLE `voice_examples` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`workspace_id` text DEFAULT 'default' NOT NULL,
	`kind` text NOT NULL,
	`style_preset` text NOT NULL,
	`subject` text NOT NULL,
	`body` text NOT NULL,
	`reason` text NOT NULL,
	`source_draft_id` integer,
	`source_reply_outcome` text,
	`created_at` text NOT NULL,
	FOREIGN KEY (`workspace_id`) REFERENCES `workspaces`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`source_draft_id`) REFERENCES `drafts`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "voice_examples_kind_valid" CHECK("voice_examples"."kind" IN ('winning', 'rejected')),
	CONSTRAINT "voice_examples_preset_valid" CHECK("voice_examples"."style_preset" IN ('direct_founder', 'technical_peer', 'consultative_exec', 'short_punchy')),
	CONSTRAINT "voice_examples_subject_present" CHECK(length(trim("voice_examples"."subject")) > 0),
	CONSTRAINT "voice_examples_body_present" CHECK(length(trim("voice_examples"."body")) > 0),
	CONSTRAINT "voice_examples_reason_present" CHECK(length(trim("voice_examples"."reason")) > 0),
	CONSTRAINT "voice_examples_created_at_utc" CHECK("voice_examples"."created_at" GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9].[0-9][0-9][0-9]Z')
);
--> statement-breakpoint
CREATE INDEX `voice_examples_workspace_kind_idx` ON `voice_examples` (`workspace_id`,`kind`,`created_at`);
--> statement-breakpoint
CREATE UNIQUE INDEX `voice_examples_source_draft_unique` ON `voice_examples` (`workspace_id`,`kind`,`source_draft_id`) WHERE `source_draft_id` IS NOT NULL;
