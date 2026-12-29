CREATE TABLE `provider_raw_logs` (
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
	CONSTRAINT "provider_raw_logs_provider_present" CHECK(length(trim("provider_raw_logs"."provider")) > 0),
	CONSTRAINT "provider_raw_logs_operation_valid" CHECK("provider_raw_logs"."operation" IN ('discover_accounts', 'find_signals')),
	CONSTRAINT "provider_raw_logs_request_json" CHECK(json_valid("provider_raw_logs"."request_summary_json")),
	CONSTRAINT "provider_raw_logs_response_json" CHECK(json_valid("provider_raw_logs"."response_json")),
	CONSTRAINT "provider_raw_logs_created_at_utc" CHECK("provider_raw_logs"."created_at" GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9].[0-9][0-9][0-9]Z')
);
--> statement-breakpoint
CREATE INDEX `provider_raw_logs_run_idx` ON `provider_raw_logs` (`run_id`);--> statement-breakpoint
CREATE INDEX `provider_raw_logs_query_idx` ON `provider_raw_logs` (`query_or_domain`);--> statement-breakpoint
DROP INDEX `signals_natural_unique`;--> statement-breakpoint
ALTER TABLE `signals` ADD `evidence_kind` text;--> statement-breakpoint
ALTER TABLE `signals` ADD `fit_score` integer;--> statement-breakpoint
ALTER TABLE `signals` ADD `timing_score` integer;--> statement-breakpoint
ALTER TABLE `signals` ADD `strength_score` integer;--> statement-breakpoint
ALTER TABLE `signals` ADD `source_score` integer;--> statement-breakpoint
ALTER TABLE `signals` ADD `total_score` integer;--> statement-breakpoint
ALTER TABLE `signals` ADD `why_now` text;--> statement-breakpoint
ALTER TABLE `signals` ADD `raw_log_id` integer REFERENCES provider_raw_logs(id);--> statement-breakpoint
CREATE UNIQUE INDEX `signals_dedupe_unique` ON `signals` (`account_id`,`source_url`,`signal_type`);--> statement-breakpoint
ALTER TABLE `accounts` ADD `icp_fit_score` integer;--> statement-breakpoint
ALTER TABLE `accounts` ADD `icp_fit_reasoning` text;--> statement-breakpoint
ALTER TABLE `accounts` ADD `raw_log_id` integer REFERENCES provider_raw_logs(id);--> statement-breakpoint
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
CREATE TRIGGER `signals_score_guard` BEFORE INSERT ON `signals`
BEGIN
  SELECT RAISE(ABORT, 'signal score out of range')
  WHERE NEW.`fit_score` NOT BETWEEN 0 AND 40
     OR NEW.`timing_score` NOT BETWEEN 0 AND 25
     OR NEW.`strength_score` NOT BETWEEN 0 AND 20
     OR NEW.`source_score` NOT BETWEEN 0 AND 15
     OR NEW.`total_score` NOT BETWEEN 0 AND 100
     OR NEW.`total_score` <> NEW.`fit_score` + NEW.`timing_score` + NEW.`strength_score` + NEW.`source_score`;
  SELECT RAISE(ABORT, 'invalid evidence_kind')
  WHERE NEW.`evidence_kind` IS NOT NULL AND NEW.`evidence_kind` NOT IN ('first_hand', 'reported', 'inferred');
END;
--> statement-breakpoint
CREATE TRIGGER `accounts_icp_guard` BEFORE INSERT ON `accounts`
WHEN NEW.`icp_fit_score` NOT BETWEEN 0 AND 100
BEGIN
  SELECT RAISE(ABORT, 'icp_fit_score out of range');
END;
