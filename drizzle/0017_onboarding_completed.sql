ALTER TABLE `workspaces` ADD `onboarding_completed` integer DEFAULT 0 NOT NULL;
--> statement-breakpoint
DROP TRIGGER `inbound_leads_guard_insert`;
--> statement-breakpoint
DROP TRIGGER `inbound_leads_guard_update`;
--> statement-breakpoint
DROP TRIGGER `inbound_leads_no_delete`;
--> statement-breakpoint
PRAGMA foreign_keys=OFF;
--> statement-breakpoint
CREATE TABLE `__new_inbound_leads` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`workspace_id` text DEFAULT 'default' NOT NULL,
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
	FOREIGN KEY (`workspace_id`) REFERENCES `workspaces`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`account_id`) REFERENCES `accounts`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "inbound_leads_email_normalized" CHECK("__new_inbound_leads"."email" = lower(trim("__new_inbound_leads"."email")) AND "__new_inbound_leads"."email" LIKE '_%@_%._%'),
	CONSTRAINT "inbound_leads_domain_normalized" CHECK("__new_inbound_leads"."domain" = lower("__new_inbound_leads"."domain") AND "__new_inbound_leads"."domain" LIKE '_%._%' AND "__new_inbound_leads"."domain" NOT LIKE 'www.%'),
	CONSTRAINT "inbound_leads_status_valid" CHECK("__new_inbound_leads"."status" IN ('received', 'enriched', 'routed', 'fallback_human', 'duplicate')),
	CONSTRAINT "inbound_leads_enrichment_valid" CHECK("__new_inbound_leads"."enrichment_status" IN ('pending', 'success', 'failed', 'timeout', 'skipped_personal_email', 'skipped_suppressed', 'dry_run')),
	CONSTRAINT "inbound_leads_duration_valid" CHECK("__new_inbound_leads"."enrichment_duration_ms" IS NULL OR "__new_inbound_leads"."enrichment_duration_ms" >= 0),
	CONSTRAINT "inbound_leads_route_valid" CHECK("__new_inbound_leads"."route_bucket" IS NULL OR "__new_inbound_leads"."route_bucket" IN ('icp_priority', 'specialist_review', 'general_inbound', 'fallback_human')),
	CONSTRAINT "inbound_leads_suppression_valid" CHECK("__new_inbound_leads"."suppression_flag" IN (0, 1)),
	CONSTRAINT "inbound_leads_notification_valid" CHECK("__new_inbound_leads"."notification_status" IS NULL OR "__new_inbound_leads"."notification_status" IN ('dry_run', 'sent', 'failed')),
	CONSTRAINT "inbound_leads_raw_json" CHECK("__new_inbound_leads"."raw_enrichment_json" IS NULL OR json_valid("__new_inbound_leads"."raw_enrichment_json")),
	CONSTRAINT "inbound_leads_received_at_utc" CHECK("__new_inbound_leads"."received_at" GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9].[0-9][0-9][0-9]Z'),
	CONSTRAINT "inbound_leads_completed_at_utc" CHECK("__new_inbound_leads"."completed_at" IS NULL OR "__new_inbound_leads"."completed_at" GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9].[0-9][0-9][0-9]Z'),
	CONSTRAINT "inbound_leads_routed_complete" CHECK("__new_inbound_leads"."status" NOT IN ('routed', 'fallback_human') OR (
        "__new_inbound_leads"."route_bucket" IS NOT NULL AND "__new_inbound_leads"."assigned_owner" IS NOT NULL AND length(trim("__new_inbound_leads"."assigned_owner")) > 0
        AND "__new_inbound_leads"."brief_text" IS NOT NULL AND "__new_inbound_leads"."brief_text" LIKE 'Who: %' AND "__new_inbound_leads"."completed_at" IS NOT NULL)),
	CONSTRAINT "inbound_leads_fallback_consistent" CHECK(("__new_inbound_leads"."status" <> 'fallback_human' OR ("__new_inbound_leads"."route_bucket" = 'fallback_human' AND "__new_inbound_leads"."fallback_reason" IS NOT NULL AND length(trim("__new_inbound_leads"."fallback_reason")) > 0))
        AND ("__new_inbound_leads"."status" <> 'routed' OR ("__new_inbound_leads"."route_bucket" <> 'fallback_human' AND "__new_inbound_leads"."fallback_reason" IS NULL AND "__new_inbound_leads"."suppression_flag" = 0
          AND "__new_inbound_leads"."enrichment_status" IN ('success', 'dry_run')))),
	CONSTRAINT "inbound_leads_notification_consistent" CHECK(("__new_inbound_leads"."notification_status" IS NULL OR "__new_inbound_leads"."brief_text" IS NOT NULL)
        AND ("__new_inbound_leads"."notification_status" IS NOT 'failed' OR ("__new_inbound_leads"."notification_error" IS NOT NULL AND length(trim("__new_inbound_leads"."notification_error")) > 0)))
);
--> statement-breakpoint
INSERT INTO `__new_inbound_leads`("id", "workspace_id", "email", "domain", "account_id", "status", "enrichment_status", "enrichment_duration_ms", "route_bucket", "assigned_owner", "fallback_reason", "suppression_flag", "brief_text", "notification_status", "notification_error", "raw_enrichment_json", "received_at", "completed_at")
SELECT "id", "workspace_id", "email", "domain", "account_id", "status", "enrichment_status", "enrichment_duration_ms",
	CASE "route_bucket"
		WHEN 'web3_audit_priority' THEN 'icp_priority'
		WHEN 'security_review' THEN 'specialist_review'
		ELSE "route_bucket"
	END,
	"assigned_owner", "fallback_reason", "suppression_flag", "brief_text", "notification_status", "notification_error", "raw_enrichment_json", "received_at", "completed_at"
FROM `inbound_leads`;
--> statement-breakpoint
DROP TABLE `inbound_leads`;
--> statement-breakpoint
ALTER TABLE `__new_inbound_leads` RENAME TO `inbound_leads`;
--> statement-breakpoint
PRAGMA foreign_keys=ON;
--> statement-breakpoint
CREATE INDEX `inbound_leads_email_idx` ON `inbound_leads` (`email`,`received_at`);
--> statement-breakpoint
CREATE INDEX `inbound_leads_workspace_idx` ON `inbound_leads` (`workspace_id`);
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
