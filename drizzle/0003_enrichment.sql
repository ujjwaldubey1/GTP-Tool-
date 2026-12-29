CREATE TABLE `enrichment_attempts` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`run_id` integer NOT NULL,
	`account_id` integer NOT NULL,
	`person_id` integer,
	`stage` text NOT NULL,
	`provider_name` text NOT NULL,
	`status` text NOT NULL,
	`result_summary` text NOT NULL,
	`verdict` text,
	`raw_response_json` text,
	`created_at` text NOT NULL,
	FOREIGN KEY (`run_id`) REFERENCES `runs`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`account_id`) REFERENCES `accounts`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`person_id`) REFERENCES `people`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "enrichment_attempts_stage_valid" CHECK("enrichment_attempts"."stage" IN ('people_discovery', 'email_finder', 'email_verifier')),
	CONSTRAINT "enrichment_attempts_status_valid" CHECK("enrichment_attempts"."status" IN ('hit', 'miss', 'skipped', 'error', 'cap_reached')),
	CONSTRAINT "enrichment_attempts_provider_present" CHECK(length(trim("enrichment_attempts"."provider_name")) > 0),
	CONSTRAINT "enrichment_attempts_verdict_valid" CHECK("enrichment_attempts"."verdict" IS NULL OR "enrichment_attempts"."verdict" IN ('valid', 'catch_all', 'invalid', 'unknown', 'unchecked')),
	CONSTRAINT "enrichment_attempts_raw_json" CHECK("enrichment_attempts"."raw_response_json" IS NULL OR json_valid("enrichment_attempts"."raw_response_json")),
	CONSTRAINT "enrichment_attempts_created_at_utc" CHECK("enrichment_attempts"."created_at" GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9].[0-9][0-9][0-9]Z')
);
--> statement-breakpoint
CREATE INDEX `enrichment_attempts_person_idx` ON `enrichment_attempts` (`person_id`);--> statement-breakpoint
CREATE INDEX `enrichment_attempts_account_idx` ON `enrichment_attempts` (`account_id`);--> statement-breakpoint
CREATE INDEX `enrichment_attempts_run_idx` ON `enrichment_attempts` (`run_id`);--> statement-breakpoint
ALTER TABLE `people` ADD `email_source` text;--> statement-breakpoint
ALTER TABLE `people` ADD `email_found_at` text;--> statement-breakpoint
ALTER TABLE `people` ADD `dropped_email` text;--> statement-breakpoint
ALTER TABLE `people` ADD `dropped_at` text;--> statement-breakpoint
CREATE UNIQUE INDEX `people_account_profile_unique` ON `people` (`account_id`,`profile_url`);--> statement-breakpoint
CREATE UNIQUE INDEX `people_account_name_unique` ON `people` (`account_id`,lower(trim("name")));--> statement-breakpoint
CREATE TRIGGER `enrichment_attempts_no_update` BEFORE UPDATE ON `enrichment_attempts`
BEGIN
  SELECT RAISE(ABORT, 'enrichment_attempts are append-only');
END;
--> statement-breakpoint
CREATE TRIGGER `enrichment_attempts_no_delete` BEFORE DELETE ON `enrichment_attempts`
BEGIN
  SELECT RAISE(ABORT, 'enrichment_attempts are append-only');
END;
--> statement-breakpoint
CREATE TRIGGER `people_keep_valid_email` BEFORE UPDATE ON `people`
WHEN OLD.`email_verification_status` = 'valid'
  AND (NEW.`email` IS NOT OLD.`email` OR NEW.`email_verification_status` <> 'valid')
BEGIN
  SELECT RAISE(ABORT, 'verified valid email cannot be overwritten');
END;
--> statement-breakpoint
CREATE TRIGGER `people_block_suppressed_update` BEFORE UPDATE OF `email` ON `people`
WHEN NEW.`email` IS NOT NULL AND EXISTS (
  SELECT 1 FROM `suppression` s JOIN `accounts` a ON a.`id` = NEW.`account_id`
  WHERE (s.`type` = 'email' AND s.`value` = NEW.`email`)
     OR (s.`type` = 'domain' AND (
          a.`domain` = s.`value`
          OR substr(a.`domain`, -length(s.`value`) - 1) = '.' || s.`value`
          OR substr(NEW.`email`, instr(NEW.`email`, '@') + 1) = s.`value`
          OR substr(NEW.`email`, -length(s.`value`) - 1) = '.' || s.`value`
        ))
)
BEGIN
  SELECT RAISE(ABORT, 'person is suppressed');
END;
