CREATE TABLE `sender_inboxes` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`workspace_id` text DEFAULT 'default' NOT NULL,
	`email` text NOT NULL,
	`domain` text NOT NULL,
	`display_name` text NOT NULL,
	`provider_kind` text NOT NULL,
	`status` text NOT NULL,
	`warmup_started_at` text,
	`base_daily_cap` integer DEFAULT 5 NOT NULL,
	`ramp_step_per_day` integer DEFAULT 3 NOT NULL,
	`max_daily_cap` integer DEFAULT 20 NOT NULL,
	`sends_total` integer DEFAULT 0 NOT NULL,
	`hard_bounces_total` integer DEFAULT 0 NOT NULL,
	`last_sent_at` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`workspace_id`) REFERENCES `workspaces`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "sender_inboxes_email_normalized" CHECK("sender_inboxes"."email" = lower(trim("sender_inboxes"."email")) AND "sender_inboxes"."email" LIKE '_%@_%._%'),
	CONSTRAINT "sender_inboxes_domain_normalized" CHECK("sender_inboxes"."domain" = lower("sender_inboxes"."domain") AND "sender_inboxes"."domain" LIKE '_%._%' AND "sender_inboxes"."domain" NOT LIKE 'www.%'),
	CONSTRAINT "sender_inboxes_display_name_present" CHECK(length(trim("sender_inboxes"."display_name")) > 0),
	CONSTRAINT "sender_inboxes_provider_valid" CHECK("sender_inboxes"."provider_kind" IN ('resend', 'smtp', 'dry_run')),
	CONSTRAINT "sender_inboxes_status_valid" CHECK("sender_inboxes"."status" IN ('active', 'warming', 'paused_bounce', 'paused_manual')),
	CONSTRAINT "sender_inboxes_caps_valid" CHECK("sender_inboxes"."base_daily_cap" BETWEEN 1 AND 100 AND "sender_inboxes"."ramp_step_per_day" BETWEEN 0 AND 100 AND "sender_inboxes"."max_daily_cap" BETWEEN 1 AND 100 AND "sender_inboxes"."base_daily_cap" <= "sender_inboxes"."max_daily_cap"),
	CONSTRAINT "sender_inboxes_counts_valid" CHECK("sender_inboxes"."sends_total" >= 0 AND "sender_inboxes"."hard_bounces_total" >= 0 AND "sender_inboxes"."hard_bounces_total" <= "sender_inboxes"."sends_total"),
	CONSTRAINT "sender_inboxes_warmup_utc" CHECK("sender_inboxes"."warmup_started_at" IS NULL OR "sender_inboxes"."warmup_started_at" GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9].[0-9][0-9][0-9]Z'),
	CONSTRAINT "sender_inboxes_last_sent_utc" CHECK("sender_inboxes"."last_sent_at" IS NULL OR "sender_inboxes"."last_sent_at" GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9].[0-9][0-9][0-9]Z'),
	CONSTRAINT "sender_inboxes_created_at_utc" CHECK("sender_inboxes"."created_at" GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9].[0-9][0-9][0-9]Z'),
	CONSTRAINT "sender_inboxes_updated_at_utc" CHECK("sender_inboxes"."updated_at" GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9].[0-9][0-9][0-9]Z')
);
--> statement-breakpoint
CREATE UNIQUE INDEX `sender_inboxes_workspace_email_unique` ON `sender_inboxes` (`workspace_id`,`email`);
--> statement-breakpoint
CREATE INDEX `sender_inboxes_workspace_status_idx` ON `sender_inboxes` (`workspace_id`,`status`);
--> statement-breakpoint
CREATE TABLE `domain_health_checks` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`workspace_id` text DEFAULT 'default' NOT NULL,
	`domain` text NOT NULL,
	`spf_status` text NOT NULL,
	`spf_record` text,
	`dmarc_status` text NOT NULL,
	`dmarc_policy` text,
	`dmarc_record` text,
	`dkim_status` text NOT NULL,
	`dkim_selector_matched` text,
	`overall_status` text NOT NULL,
	`score` integer NOT NULL,
	`recommendations_json` text NOT NULL,
	`checked_at` text NOT NULL,
	FOREIGN KEY (`workspace_id`) REFERENCES `workspaces`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "domain_health_checks_domain_normalized" CHECK("domain_health_checks"."domain" = lower("domain_health_checks"."domain") AND "domain_health_checks"."domain" LIKE '_%._%' AND "domain_health_checks"."domain" NOT LIKE 'www.%'),
	CONSTRAINT "domain_health_checks_spf_status_valid" CHECK("domain_health_checks"."spf_status" IN ('pass', 'warn', 'critical')),
	CONSTRAINT "domain_health_checks_dmarc_status_valid" CHECK("domain_health_checks"."dmarc_status" IN ('pass', 'warn', 'critical')),
	CONSTRAINT "domain_health_checks_dkim_status_valid" CHECK("domain_health_checks"."dkim_status" IN ('pass', 'warn', 'critical')),
	CONSTRAINT "domain_health_checks_overall_valid" CHECK("domain_health_checks"."overall_status" IN ('healthy', 'warning', 'critical')),
	CONSTRAINT "domain_health_checks_score_valid" CHECK("domain_health_checks"."score" BETWEEN 0 AND 100),
	CONSTRAINT "domain_health_checks_recommendations_json" CHECK(json_valid("domain_health_checks"."recommendations_json")),
	CONSTRAINT "domain_health_checks_checked_at_utc" CHECK("domain_health_checks"."checked_at" GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9].[0-9][0-9][0-9]Z')
);
--> statement-breakpoint
CREATE INDEX `domain_health_checks_workspace_domain_idx` ON `domain_health_checks` (`workspace_id`,`domain`,`checked_at`);
--> statement-breakpoint
ALTER TABLE `workspace_send_settings` ADD `bounce_breaker_paused` integer DEFAULT 0 NOT NULL;
--> statement-breakpoint
ALTER TABLE `sequences` ADD `sender_inbox_id` integer REFERENCES `sender_inboxes`(`id`);
--> statement-breakpoint
ALTER TABLE `sends` ADD `sender_inbox_id` integer REFERENCES `sender_inboxes`(`id`);
--> statement-breakpoint
DROP TRIGGER IF EXISTS `sends_guard_update`;
--> statement-breakpoint
CREATE TRIGGER `sends_guard_update` BEFORE UPDATE ON `sends`
BEGIN
  SELECT RAISE(ABORT, 'sends can only be finalized once')
  WHERE OLD.`mode` <> 'live' OR OLD.`status` <> 'failed' OR OLD.`error_message` <> 'send in progress'
    OR NEW.`draft_id` IS NOT OLD.`draft_id` OR NEW.`run_id` IS NOT OLD.`run_id` OR NEW.`mode` IS NOT OLD.`mode`
    OR NEW.`provider_name` IS NOT OLD.`provider_name` OR NEW.`recipient_email` IS NOT OLD.`recipient_email`
    OR NEW.`subject` IS NOT OLD.`subject` OR NEW.`final_body` IS NOT OLD.`final_body`
    OR NEW.`sequence_step_id` IS NOT OLD.`sequence_step_id`
    OR NEW.`sender_inbox_id` IS NOT OLD.`sender_inbox_id`;
END;
