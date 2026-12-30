CREATE TABLE `workspaces` (
	`id` text PRIMARY KEY NOT NULL,
	`slug` text NOT NULL,
	`name` text NOT NULL,
	`product_name` text NOT NULL,
	`product_url` text,
	`tagline` text,
	`do_not_pitch_json` text DEFAULT '[]' NOT NULL,
	`default_owner` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	CONSTRAINT "workspaces_id_slug" CHECK("workspaces"."id" = "workspaces"."slug"),
	CONSTRAINT "workspaces_slug_format" CHECK("workspaces"."slug" GLOB '[a-z0-9-]*' AND "workspaces"."slug" NOT GLOB '*[^a-z0-9-]*' AND length("workspaces"."slug") BETWEEN 1 AND 64),
	CONSTRAINT "workspaces_name_present" CHECK(length(trim("workspaces"."name")) > 0),
	CONSTRAINT "workspaces_product_name_present" CHECK(length(trim("workspaces"."product_name")) > 0),
	CONSTRAINT "workspaces_do_not_pitch_json" CHECK(json_valid("workspaces"."do_not_pitch_json")),
	CONSTRAINT "workspaces_created_at_utc" CHECK("workspaces"."created_at" GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9].[0-9][0-9][0-9]Z'),
	CONSTRAINT "workspaces_updated_at_utc" CHECK("workspaces"."updated_at" GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9].[0-9][0-9][0-9]Z')
);
--> statement-breakpoint
CREATE UNIQUE INDEX `workspaces_slug_unique` ON `workspaces` (`slug`);
--> statement-breakpoint
INSERT INTO `workspaces` (`id`, `slug`, `name`, `product_name`, `product_url`, `tagline`, `do_not_pitch_json`, `default_owner`, `created_at`, `updated_at`)
VALUES ('default', 'default', 'Default Workspace', 'GTM Agent', NULL, NULL, '[]', NULL, '2026-12-30T00:00:00.000Z', '2026-12-30T00:00:00.000Z');
--> statement-breakpoint
CREATE TABLE `workspace_state` (
	`id` text PRIMARY KEY NOT NULL,
	`workspace_id` text NOT NULL REFERENCES `workspaces`(`id`) ON DELETE restrict,
	CONSTRAINT "workspace_state_singleton" CHECK("workspace_state"."id" = 'active')
);
--> statement-breakpoint
INSERT INTO `workspace_state` (`id`, `workspace_id`) VALUES ('active', 'default');
--> statement-breakpoint
ALTER TABLE `accounts` ADD COLUMN `workspace_id` text NOT NULL DEFAULT 'default' REFERENCES `workspaces`(`id`);
--> statement-breakpoint
ALTER TABLE `people` ADD COLUMN `workspace_id` text NOT NULL DEFAULT 'default' REFERENCES `workspaces`(`id`);
--> statement-breakpoint
ALTER TABLE `signals` ADD COLUMN `workspace_id` text NOT NULL DEFAULT 'default' REFERENCES `workspaces`(`id`);
--> statement-breakpoint
ALTER TABLE `outreach_opportunities` ADD COLUMN `workspace_id` text NOT NULL DEFAULT 'default' REFERENCES `workspaces`(`id`);
--> statement-breakpoint
ALTER TABLE `suppression` ADD COLUMN `workspace_id` text NOT NULL DEFAULT 'default' REFERENCES `workspaces`(`id`);
--> statement-breakpoint
ALTER TABLE `runs` ADD COLUMN `workspace_id` text NOT NULL DEFAULT 'default' REFERENCES `workspaces`(`id`);
--> statement-breakpoint
ALTER TABLE `events` ADD COLUMN `workspace_id` text NOT NULL DEFAULT 'default' REFERENCES `workspaces`(`id`);
--> statement-breakpoint
ALTER TABLE `provider_raw_logs` ADD COLUMN `workspace_id` text NOT NULL DEFAULT 'default' REFERENCES `workspaces`(`id`);
--> statement-breakpoint
ALTER TABLE `enrichment_attempts` ADD COLUMN `workspace_id` text NOT NULL DEFAULT 'default' REFERENCES `workspaces`(`id`);
--> statement-breakpoint
ALTER TABLE `drafts` ADD COLUMN `workspace_id` text NOT NULL DEFAULT 'default' REFERENCES `workspaces`(`id`);
--> statement-breakpoint
ALTER TABLE `approvals` ADD COLUMN `workspace_id` text NOT NULL DEFAULT 'default' REFERENCES `workspaces`(`id`);
--> statement-breakpoint
ALTER TABLE `sends` ADD COLUMN `workspace_id` text NOT NULL DEFAULT 'default' REFERENCES `workspaces`(`id`);
--> statement-breakpoint
ALTER TABLE `replies` ADD COLUMN `workspace_id` text NOT NULL DEFAULT 'default' REFERENCES `workspaces`(`id`);
--> statement-breakpoint
ALTER TABLE `inbound_leads` ADD COLUMN `workspace_id` text NOT NULL DEFAULT 'default' REFERENCES `workspaces`(`id`);
--> statement-breakpoint
ALTER TABLE `webhook_deliveries` ADD COLUMN `workspace_id` text NOT NULL DEFAULT 'default' REFERENCES `workspaces`(`id`);
--> statement-breakpoint
ALTER TABLE `weekly_metrics` ADD COLUMN `workspace_id` text NOT NULL DEFAULT 'default' REFERENCES `workspaces`(`id`);
--> statement-breakpoint
DROP INDEX `accounts_domain_unique`;
--> statement-breakpoint
CREATE UNIQUE INDEX `accounts_workspace_domain_unique` ON `accounts` (`workspace_id`, `domain`);
--> statement-breakpoint
CREATE INDEX `accounts_workspace_idx` ON `accounts` (`workspace_id`);
--> statement-breakpoint
DROP INDEX `people_person_key_unique`;
--> statement-breakpoint
DROP INDEX `people_email_unique`;
--> statement-breakpoint
DROP INDEX `people_profile_url_unique`;
--> statement-breakpoint
CREATE UNIQUE INDEX `people_workspace_person_key_unique` ON `people` (`workspace_id`, `person_key`);
--> statement-breakpoint
CREATE UNIQUE INDEX `people_workspace_email_unique` ON `people` (`workspace_id`, `email`);
--> statement-breakpoint
CREATE UNIQUE INDEX `people_workspace_profile_url_unique` ON `people` (`workspace_id`, `profile_url`);
--> statement-breakpoint
CREATE INDEX `people_workspace_idx` ON `people` (`workspace_id`);
--> statement-breakpoint
DROP INDEX `signals_signal_key_unique`;
--> statement-breakpoint
CREATE UNIQUE INDEX `signals_workspace_signal_key_unique` ON `signals` (`workspace_id`, `signal_key`);
--> statement-breakpoint
CREATE INDEX `signals_workspace_idx` ON `signals` (`workspace_id`);
--> statement-breakpoint
CREATE INDEX `outreach_opportunities_workspace_idx` ON `outreach_opportunities` (`workspace_id`);
--> statement-breakpoint
DROP INDEX `suppression_type_value_unique`;
--> statement-breakpoint
CREATE UNIQUE INDEX `suppression_workspace_type_value_unique` ON `suppression` (`workspace_id`, `type`, `value`);
--> statement-breakpoint
CREATE INDEX `suppression_workspace_idx` ON `suppression` (`workspace_id`);
--> statement-breakpoint
CREATE INDEX `runs_workspace_idx` ON `runs` (`workspace_id`);
--> statement-breakpoint
CREATE INDEX `events_workspace_idx` ON `events` (`workspace_id`);
--> statement-breakpoint
CREATE INDEX `drafts_workspace_idx` ON `drafts` (`workspace_id`);
--> statement-breakpoint
CREATE INDEX `inbound_leads_workspace_idx` ON `inbound_leads` (`workspace_id`);
--> statement-breakpoint
DROP INDEX `weekly_metrics_week_unique`;
--> statement-breakpoint
CREATE UNIQUE INDEX `weekly_metrics_workspace_week_unique` ON `weekly_metrics` (`workspace_id`, `week_start`);
--> statement-breakpoint
DROP TRIGGER `accounts_block_suppressed`;
--> statement-breakpoint
DROP TRIGGER `people_block_suppressed`;
--> statement-breakpoint
DROP TRIGGER `signals_block_suppressed`;
--> statement-breakpoint
DROP TRIGGER `opportunities_guard_insert`;
--> statement-breakpoint
CREATE TRIGGER `accounts_block_suppressed` BEFORE INSERT ON `accounts`
WHEN EXISTS (
  SELECT 1 FROM `suppression` s
  WHERE s.`workspace_id` = NEW.`workspace_id`
    AND s.`type` = 'domain'
    AND (NEW.`domain` = s.`value` OR substr(NEW.`domain`, -length(s.`value`) - 1) = '.' || s.`value`)
)
BEGIN
  SELECT RAISE(ABORT, 'account domain is suppressed');
END;
--> statement-breakpoint
CREATE TRIGGER `people_block_suppressed` BEFORE INSERT ON `people`
WHEN EXISTS (
  SELECT 1 FROM `suppression` s JOIN `accounts` a ON a.`id` = NEW.`account_id`
  WHERE s.`workspace_id` = NEW.`workspace_id`
    AND (
      (s.`type` = 'email' AND s.`value` = NEW.`email`)
      OR (s.`type` = 'domain' AND (
           a.`domain` = s.`value`
           OR substr(a.`domain`, -length(s.`value`) - 1) = '.' || s.`value`
           OR (NEW.`email` IS NOT NULL AND (
             substr(NEW.`email`, instr(NEW.`email`, '@') + 1) = s.`value`
             OR substr(NEW.`email`, -length(s.`value`) - 1) = '.' || s.`value`
           ))
         ))
    )
)
BEGIN
  SELECT RAISE(ABORT, 'person is suppressed');
END;
--> statement-breakpoint
CREATE TRIGGER `signals_block_suppressed` BEFORE INSERT ON `signals`
WHEN EXISTS (
  SELECT 1 FROM `suppression` s JOIN `accounts` a ON a.`id` = NEW.`account_id`
  WHERE s.`workspace_id` = NEW.`workspace_id`
    AND s.`type` = 'domain'
    AND (a.`domain` = s.`value` OR substr(a.`domain`, -length(s.`value`) - 1) = '.' || s.`value`)
)
BEGIN
  SELECT RAISE(ABORT, 'account domain is suppressed');
END;
--> statement-breakpoint
CREATE TRIGGER `opportunities_guard_insert` BEFORE INSERT ON `outreach_opportunities`
BEGIN
  SELECT RAISE(ABORT, 'person and signal belong to different accounts')
  WHERE (SELECT `account_id` FROM `people` WHERE `id` = NEW.`person_id`)
     <> (SELECT `account_id` FROM `signals` WHERE `id` = NEW.`signal_id`);

  SELECT RAISE(ABORT, 'opportunity is suppressed')
  WHERE EXISTS (
    SELECT 1 FROM `people` p
    JOIN `accounts` a ON a.`id` = p.`account_id`
    JOIN `suppression` s ON s.`workspace_id` = NEW.`workspace_id` AND (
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

  SELECT RAISE(ABORT, 'only verified valid emails can be queued')
  WHERE NEW.`status` = 'queued'
    AND (SELECT `email_verification_status` FROM `people` WHERE `id` = NEW.`person_id`) <> 'valid';
END;
