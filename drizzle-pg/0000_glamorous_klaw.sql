CREATE TABLE "accounts" (
	"id" serial PRIMARY KEY NOT NULL,
	"workspace_id" text DEFAULT 'default' NOT NULL,
	"domain" text NOT NULL,
	"name" text NOT NULL,
	"segment" text,
	"status" text DEFAULT 'new' NOT NULL,
	"source_url" text NOT NULL,
	"source_date" text NOT NULL,
	"checked_at" text NOT NULL,
	"created_at" text NOT NULL,
	"updated_at" text NOT NULL,
	"icp_fit_score" integer,
	"icp_fit_reasoning" text,
	"raw_log_id" integer,
	"qualification_status" text,
	"qualification_score" integer,
	"qualification_reasons_json" jsonb,
	"qualified_at" text,
	CONSTRAINT "accounts_domain_normalized" CHECK ("accounts"."domain" = lower("accounts"."domain") AND "accounts"."domain" LIKE '_%._%' AND "accounts"."domain" NOT LIKE 'www.%'),
	CONSTRAINT "accounts_name_present" CHECK (length(trim("accounts"."name")) > 0),
	CONSTRAINT "accounts_status_valid" CHECK ("accounts"."status" IN ('new', 'qualified', 'held', 'disqualified')),
	CONSTRAINT "accounts_source_url_valid" CHECK (("accounts"."source_url" LIKE 'http://_%' OR "accounts"."source_url" LIKE 'https://_%')),
	CONSTRAINT "accounts_source_date_valid" CHECK ("accounts"."source_date" ~ '^[0-9]{4}-[0-1][0-9]-[0-3][0-9]$'),
	CONSTRAINT "accounts_checked_at_utc" CHECK ("accounts"."checked_at" ~ '^[0-9]{4}-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9]\.[0-9]{3}Z$'),
	CONSTRAINT "accounts_created_at_utc" CHECK ("accounts"."created_at" ~ '^[0-9]{4}-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9]\.[0-9]{3}Z$'),
	CONSTRAINT "accounts_updated_at_utc" CHECK ("accounts"."updated_at" ~ '^[0-9]{4}-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9]\.[0-9]{3}Z$')
);
--> statement-breakpoint
CREATE TABLE "api_usage_logs" (
	"id" serial PRIMARY KEY NOT NULL,
	"workspace_id" text DEFAULT 'default' NOT NULL,
	"run_id" integer,
	"provider" text NOT NULL,
	"operation" text NOT NULL,
	"outcome" text NOT NULL,
	"estimated_cost_usd" double precision DEFAULT 0 NOT NULL,
	"saved_cost_usd" double precision DEFAULT 0 NOT NULL,
	"created_at" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "approvals" (
	"id" serial PRIMARY KEY NOT NULL,
	"workspace_id" text DEFAULT 'default' NOT NULL,
	"draft_id" integer NOT NULL,
	"decision" text NOT NULL,
	"approver_name" text NOT NULL,
	"reason" text,
	"edited_subject" text,
	"edited_body" text,
	"decided_at" text NOT NULL,
	CONSTRAINT "approvals_decision_valid" CHECK ("approvals"."decision" IN ('approved', 'rejected')),
	CONSTRAINT "approvals_approver_named" CHECK (length(trim("approvals"."approver_name")) >= 2 AND lower(trim("approvals"."approver_name")) NOT IN ('operator', 'cli', 'system', 'agent', 'auto', 'unknown', 'admin', 'bot', 'ai')),
	CONSTRAINT "approvals_decided_at_utc" CHECK ("approvals"."decided_at" ~ '^[0-9]{4}-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9]\.[0-9]{3}Z$')
);
--> statement-breakpoint
CREATE TABLE "crm_sync_links" (
	"id" serial PRIMARY KEY NOT NULL,
	"workspace_id" text DEFAULT 'default' NOT NULL,
	"provider" text NOT NULL,
	"entity_type" text NOT NULL,
	"local_id" integer NOT NULL,
	"remote_id" text NOT NULL,
	"remote_stage" text,
	"status" text NOT NULL,
	"last_error" text,
	"last_synced_at" text NOT NULL,
	"created_at" text NOT NULL,
	CONSTRAINT "crm_sync_links_provider_valid" CHECK ("crm_sync_links"."provider" IN ('hubspot', 'attio', 'dry_run')),
	CONSTRAINT "crm_sync_links_entity_valid" CHECK ("crm_sync_links"."entity_type" IN ('account', 'person', 'send', 'reply')),
	CONSTRAINT "crm_sync_links_status_valid" CHECK ("crm_sync_links"."status" IN ('synced', 'error', 'dry_run'))
);
--> statement-breakpoint
CREATE TABLE "domain_health_checks" (
	"id" serial PRIMARY KEY NOT NULL,
	"workspace_id" text DEFAULT 'default' NOT NULL,
	"domain" text NOT NULL,
	"spf_status" text NOT NULL,
	"spf_record" text,
	"dmarc_status" text NOT NULL,
	"dmarc_policy" text,
	"dmarc_record" text,
	"dkim_status" text NOT NULL,
	"dkim_selector_matched" text,
	"overall_status" text NOT NULL,
	"score" integer NOT NULL,
	"recommendations_json" jsonb NOT NULL,
	"checked_at" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "drafts" (
	"id" serial PRIMARY KEY NOT NULL,
	"workspace_id" text DEFAULT 'default' NOT NULL,
	"run_id" integer NOT NULL,
	"opportunity_id" integer,
	"account_id" integer NOT NULL,
	"person_id" integer,
	"signal_id" integer,
	"status" text NOT NULL,
	"subject" text,
	"body" text,
	"word_count" integer,
	"sentence_count" integer,
	"cited_signal_url" text,
	"cited_proof_url" text,
	"research_brief_json" jsonb,
	"validator_checks_json" jsonb,
	"drop_reason" text,
	"provider_name" text NOT NULL,
	"model_name" text NOT NULL,
	"style_preset" text DEFAULT 'direct_founder' NOT NULL,
	"created_at" text NOT NULL,
	CONSTRAINT "drafts_status_valid" CHECK ("drafts"."status" IN ('pending_review', 'approved', 'rejected', 'sent', 'dropped')),
	CONSTRAINT "drafts_provider_present" CHECK (length(trim("drafts"."provider_name")) > 0 AND length(trim("drafts"."model_name")) > 0),
	CONSTRAINT "drafts_created_at_utc" CHECK ("drafts"."created_at" ~ '^[0-9]{4}-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9]\.[0-9]{3}Z$'),
	CONSTRAINT "drafts_style_preset_valid" CHECK ("drafts"."style_preset" IN ('direct_founder', 'technical_peer', 'consultative_exec', 'short_punchy')),
	CONSTRAINT "drafts_word_cap" CHECK ("drafts"."word_count" IS NULL OR "drafts"."word_count" BETWEEN 1 AND 75)
);
--> statement-breakpoint
CREATE TABLE "enrichment_attempts" (
	"id" serial PRIMARY KEY NOT NULL,
	"workspace_id" text DEFAULT 'default' NOT NULL,
	"run_id" integer NOT NULL,
	"account_id" integer NOT NULL,
	"person_id" integer,
	"stage" text NOT NULL,
	"provider_name" text NOT NULL,
	"status" text NOT NULL,
	"result_summary" text NOT NULL,
	"verdict" text,
	"raw_response_json" jsonb,
	"created_at" text NOT NULL,
	CONSTRAINT "enrichment_attempts_stage_valid" CHECK ("enrichment_attempts"."stage" IN ('people_discovery', 'email_finder', 'email_verifier')),
	CONSTRAINT "enrichment_attempts_status_valid" CHECK ("enrichment_attempts"."status" IN ('hit', 'miss', 'skipped', 'error', 'cap_reached')),
	CONSTRAINT "enrichment_attempts_provider_present" CHECK (length(trim("enrichment_attempts"."provider_name")) > 0),
	CONSTRAINT "enrichment_attempts_created_at_utc" CHECK ("enrichment_attempts"."created_at" ~ '^[0-9]{4}-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9]\.[0-9]{3}Z$')
);
--> statement-breakpoint
CREATE TABLE "enrichment_cache" (
	"id" serial PRIMARY KEY NOT NULL,
	"workspace_id" text DEFAULT 'default' NOT NULL,
	"cache_kind" text NOT NULL,
	"normalized_key" text NOT NULL,
	"provider_name" text NOT NULL,
	"payload_json" jsonb NOT NULL,
	"fetched_at" text NOT NULL,
	"expires_at" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "events" (
	"id" serial PRIMARY KEY NOT NULL,
	"workspace_id" text DEFAULT 'default' NOT NULL,
	"timestamp" text NOT NULL,
	"run_id" integer,
	"entity_type" text NOT NULL,
	"entity_id" integer,
	"action" text NOT NULL,
	"outcome" text NOT NULL,
	"actor" text NOT NULL,
	"details" jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "inbound_leads" (
	"id" serial PRIMARY KEY NOT NULL,
	"workspace_id" text DEFAULT 'default' NOT NULL,
	"email" text NOT NULL,
	"domain" text NOT NULL,
	"account_id" integer,
	"status" text DEFAULT 'received' NOT NULL,
	"enrichment_status" text DEFAULT 'pending' NOT NULL,
	"enrichment_duration_ms" integer,
	"route_bucket" text,
	"assigned_owner" text,
	"fallback_reason" text,
	"suppression_flag" boolean DEFAULT false NOT NULL,
	"brief_text" text,
	"notification_status" text,
	"notification_error" text,
	"raw_enrichment_json" jsonb,
	"received_at" text NOT NULL,
	"completed_at" text,
	CONSTRAINT "inbound_leads_status_valid" CHECK ("inbound_leads"."status" IN ('received', 'enriched', 'routed', 'fallback_human', 'duplicate'))
);
--> statement-breakpoint
CREATE TABLE "outreach_opportunities" (
	"id" serial PRIMARY KEY NOT NULL,
	"workspace_id" text DEFAULT 'default' NOT NULL,
	"person_id" integer NOT NULL,
	"signal_id" integer NOT NULL,
	"source_url" text NOT NULL,
	"status" text DEFAULT 'held' NOT NULL,
	"created_at" text NOT NULL,
	CONSTRAINT "outreach_opportunities_source_url_valid" CHECK (("outreach_opportunities"."source_url" LIKE 'http://_%' OR "outreach_opportunities"."source_url" LIKE 'https://_%')),
	CONSTRAINT "outreach_opportunities_status_valid" CHECK ("outreach_opportunities"."status" IN ('queued', 'held')),
	CONSTRAINT "outreach_opportunities_created_at_utc" CHECK ("outreach_opportunities"."created_at" ~ '^[0-9]{4}-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9]\.[0-9]{3}Z$')
);
--> statement-breakpoint
CREATE TABLE "people" (
	"id" serial PRIMARY KEY NOT NULL,
	"workspace_id" text DEFAULT 'default' NOT NULL,
	"person_key" text NOT NULL,
	"account_id" integer NOT NULL,
	"name" text NOT NULL,
	"title" text,
	"profile_url" text,
	"email" text,
	"email_verification_status" text DEFAULT 'unchecked' NOT NULL,
	"verified_at" text,
	"source_url" text NOT NULL,
	"checked_at" text NOT NULL,
	"email_source" text,
	"email_found_at" text,
	"dropped_email" text,
	"dropped_at" text,
	CONSTRAINT "people_key_present" CHECK (length(trim("people"."person_key")) > 0),
	CONSTRAINT "people_name_present" CHECK (length(trim("people"."name")) > 0),
	CONSTRAINT "people_profile_url_valid" CHECK ("people"."profile_url" IS NULL OR ("people"."profile_url" LIKE 'http://_%' OR "people"."profile_url" LIKE 'https://_%')),
	CONSTRAINT "people_email_normalized" CHECK ("people"."email" IS NULL OR ("people"."email" = lower("people"."email") AND "people"."email" LIKE '_%@_%._%')),
	CONSTRAINT "people_verification_valid" CHECK ("people"."email_verification_status" IN ('valid', 'catch_all', 'invalid', 'unknown', 'unchecked')),
	CONSTRAINT "people_source_url_valid" CHECK (("people"."source_url" LIKE 'http://_%' OR "people"."source_url" LIKE 'https://_%')),
	CONSTRAINT "people_checked_at_utc" CHECK ("people"."checked_at" ~ '^[0-9]{4}-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9]\.[0-9]{3}Z$')
);
--> statement-breakpoint
CREATE TABLE "provider_raw_logs" (
	"id" serial PRIMARY KEY NOT NULL,
	"workspace_id" text DEFAULT 'default' NOT NULL,
	"run_id" integer NOT NULL,
	"provider" text NOT NULL,
	"endpoint" text NOT NULL,
	"operation" text NOT NULL,
	"query_or_domain" text NOT NULL,
	"request_summary_json" jsonb NOT NULL,
	"response_json" jsonb NOT NULL,
	"http_status" integer,
	"created_at" text NOT NULL,
	CONSTRAINT "provider_raw_logs_provider_present" CHECK (length(trim("provider_raw_logs"."provider")) > 0),
	CONSTRAINT "provider_raw_logs_operation_valid" CHECK ("provider_raw_logs"."operation" IN ('discover_accounts', 'find_signals', 'inbound_lookup', 'monitor_webhook')),
	CONSTRAINT "provider_raw_logs_created_at_utc" CHECK ("provider_raw_logs"."created_at" ~ '^[0-9]{4}-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9]\.[0-9]{3}Z$')
);
--> statement-breakpoint
CREATE TABLE "replies" (
	"id" serial PRIMARY KEY NOT NULL,
	"workspace_id" text DEFAULT 'default' NOT NULL,
	"send_id" integer NOT NULL,
	"account_id" integer NOT NULL,
	"person_id" integer NOT NULL,
	"outcome" text NOT NULL,
	"notes" text,
	"received_at" text NOT NULL,
	"logged_at" text NOT NULL,
	CONSTRAINT "replies_outcome_valid" CHECK ("replies"."outcome" IN ('positive_meeting', 'interested', 'neutral', 'not_interested', 'opt_out', 'hard_bounce'))
);
--> statement-breakpoint
CREATE TABLE "runs" (
	"id" serial PRIMARY KEY NOT NULL,
	"workspace_id" text DEFAULT 'default' NOT NULL,
	"kind" text NOT NULL,
	"status" text DEFAULT 'running' NOT NULL,
	"started_at" text NOT NULL,
	"ended_at" text,
	"created_count" integer DEFAULT 0 NOT NULL,
	"duplicate_count" integer DEFAULT 0 NOT NULL,
	"rejected_count" integer DEFAULT 0 NOT NULL,
	"suppressed_count" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "runs_kind_valid" CHECK ("runs"."kind" IN ('csv_import', 'demo_seed', 'discovery', 'enrichment', 'qualification', 'drafting', 'sending', 'inbound', 'webhook', 'monday')),
	CONSTRAINT "runs_status_valid" CHECK ("runs"."status" IN ('running', 'completed', 'failed')),
	CONSTRAINT "runs_started_at_utc" CHECK ("runs"."started_at" ~ '^[0-9]{4}-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9]\.[0-9]{3}Z$'),
	CONSTRAINT "runs_ended_at_utc" CHECK ("runs"."ended_at" IS NULL OR "runs"."ended_at" ~ '^[0-9]{4}-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9]\.[0-9]{3}Z$'),
	CONSTRAINT "runs_counts_non_negative" CHECK ("runs"."created_count" >= 0 AND "runs"."duplicate_count" >= 0 AND "runs"."rejected_count" >= 0 AND "runs"."suppressed_count" >= 0)
);
--> statement-breakpoint
CREATE TABLE "sender_inboxes" (
	"id" serial PRIMARY KEY NOT NULL,
	"workspace_id" text DEFAULT 'default' NOT NULL,
	"email" text NOT NULL,
	"domain" text NOT NULL,
	"display_name" text NOT NULL,
	"provider_kind" text NOT NULL,
	"status" text NOT NULL,
	"warmup_started_at" text,
	"base_daily_cap" integer DEFAULT 5 NOT NULL,
	"ramp_step_per_day" integer DEFAULT 3 NOT NULL,
	"max_daily_cap" integer DEFAULT 20 NOT NULL,
	"sends_total" integer DEFAULT 0 NOT NULL,
	"hard_bounces_total" integer DEFAULT 0 NOT NULL,
	"last_sent_at" text,
	"created_at" text NOT NULL,
	"updated_at" text NOT NULL,
	CONSTRAINT "sender_inboxes_provider_valid" CHECK ("sender_inboxes"."provider_kind" IN ('resend', 'smtp', 'dry_run')),
	CONSTRAINT "sender_inboxes_status_valid" CHECK ("sender_inboxes"."status" IN ('active', 'warming', 'paused_bounce', 'paused_manual'))
);
--> statement-breakpoint
CREATE TABLE "sends" (
	"id" serial PRIMARY KEY NOT NULL,
	"workspace_id" text DEFAULT 'default' NOT NULL,
	"draft_id" integer NOT NULL,
	"run_id" integer NOT NULL,
	"provider_name" text NOT NULL,
	"mode" text NOT NULL,
	"recipient_email" text NOT NULL,
	"subject" text NOT NULL,
	"final_body" text NOT NULL,
	"provider_message_id" text,
	"status" text NOT NULL,
	"error_message" text,
	"sent_at" text NOT NULL,
	"sequence_step_id" integer,
	"sender_inbox_id" integer,
	CONSTRAINT "sends_mode_valid" CHECK ("sends"."mode" IN ('dry_run', 'live')),
	CONSTRAINT "sends_status_valid" CHECK ("sends"."status" IN ('sent', 'dry_run_logged', 'failed')),
	CONSTRAINT "sends_unsubscribe_present" CHECK (position('Reply ''stop'' anytime and I won''t follow up.' in "sends"."final_body") > 0)
);
--> statement-breakpoint
CREATE TABLE "sequence_steps" (
	"id" serial PRIMARY KEY NOT NULL,
	"sequence_id" integer NOT NULL,
	"workspace_id" text DEFAULT 'default' NOT NULL,
	"step_number" integer NOT NULL,
	"delay_days" integer NOT NULL,
	"subject" text NOT NULL,
	"body" text NOT NULL,
	"scheduled_for" text NOT NULL,
	"status" text NOT NULL,
	"send_id" integer,
	"sent_at" text,
	"created_at" text NOT NULL,
	CONSTRAINT "sequence_steps_number_valid" CHECK ("sequence_steps"."step_number" IN (1, 2, 3)),
	CONSTRAINT "sequence_steps_status_valid" CHECK ("sequence_steps"."status" IN ('scheduled', 'sent', 'dry_run_logged', 'failed', 'canceled_on_reply', 'canceled_on_bounce', 'canceled_on_suppression', 'canceled_manual'))
);
--> statement-breakpoint
CREATE TABLE "sequences" (
	"id" serial PRIMARY KEY NOT NULL,
	"workspace_id" text DEFAULT 'default' NOT NULL,
	"draft_id" integer NOT NULL,
	"account_id" integer NOT NULL,
	"person_id" integer NOT NULL,
	"status" text NOT NULL,
	"approver_name" text NOT NULL,
	"approved_at" text NOT NULL,
	"created_at" text NOT NULL,
	"updated_at" text NOT NULL,
	"sender_inbox_id" integer,
	CONSTRAINT "sequences_status_valid" CHECK ("sequences"."status" IN ('active', 'paused', 'completed', 'canceled_on_reply', 'canceled_on_bounce', 'canceled_on_suppression', 'canceled_manual'))
);
--> statement-breakpoint
CREATE TABLE "signals" (
	"id" serial PRIMARY KEY NOT NULL,
	"workspace_id" text DEFAULT 'default' NOT NULL,
	"signal_key" text NOT NULL,
	"account_id" integer NOT NULL,
	"signal_type" text NOT NULL,
	"description" text NOT NULL,
	"source_url" text NOT NULL,
	"signal_date" text NOT NULL,
	"checked_at" text NOT NULL,
	"evidence_kind" text,
	"fit_score" integer,
	"timing_score" integer,
	"strength_score" integer,
	"source_score" integer,
	"total_score" integer,
	"why_now" text,
	"raw_log_id" integer,
	CONSTRAINT "signals_key_present" CHECK (length(trim("signals"."signal_key")) > 0),
	CONSTRAINT "signals_type_present" CHECK (length(trim("signals"."signal_type")) > 0),
	CONSTRAINT "signals_description_present" CHECK (length(trim("signals"."description")) > 0),
	CONSTRAINT "signals_source_url_valid" CHECK (("signals"."source_url" LIKE 'http://_%' OR "signals"."source_url" LIKE 'https://_%')),
	CONSTRAINT "signals_signal_date_valid" CHECK ("signals"."signal_date" ~ '^[0-9]{4}-[0-1][0-9]-[0-3][0-9]$'),
	CONSTRAINT "signals_checked_at_utc" CHECK ("signals"."checked_at" ~ '^[0-9]{4}-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9]\.[0-9]{3}Z$')
);
--> statement-breakpoint
CREATE TABLE "suppression" (
	"id" serial PRIMARY KEY NOT NULL,
	"workspace_id" text DEFAULT 'default' NOT NULL,
	"type" text NOT NULL,
	"value" text NOT NULL,
	"reason" text NOT NULL,
	"added_by" text NOT NULL,
	"created_at" text NOT NULL,
	CONSTRAINT "suppression_type_valid" CHECK ("suppression"."type" IN ('domain', 'email')),
	CONSTRAINT "suppression_value_normalized" CHECK (length(trim("suppression"."value")) > 0 AND "suppression"."value" = lower("suppression"."value")),
	CONSTRAINT "suppression_reason_present" CHECK (length(trim("suppression"."reason")) > 0),
	CONSTRAINT "suppression_added_by_present" CHECK (length(trim("suppression"."added_by")) > 0),
	CONSTRAINT "suppression_created_at_utc" CHECK ("suppression"."created_at" ~ '^[0-9]{4}-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9]\.[0-9]{3}Z$')
);
--> statement-breakpoint
CREATE TABLE "voice_examples" (
	"id" serial PRIMARY KEY NOT NULL,
	"workspace_id" text DEFAULT 'default' NOT NULL,
	"kind" text NOT NULL,
	"style_preset" text NOT NULL,
	"subject" text NOT NULL,
	"body" text NOT NULL,
	"reason" text NOT NULL,
	"source_draft_id" integer,
	"source_reply_outcome" text,
	"created_at" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "webhook_deliveries" (
	"id" serial PRIMARY KEY NOT NULL,
	"workspace_id" text DEFAULT 'default' NOT NULL,
	"delivery_key" text NOT NULL,
	"provider" text DEFAULT 'exa_monitor' NOT NULL,
	"status" text NOT NULL,
	"items_received" integer DEFAULT 0 NOT NULL,
	"signals_created" integer DEFAULT 0 NOT NULL,
	"signals_rejected" integer DEFAULT 0 NOT NULL,
	"received_at" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "weekly_metrics" (
	"id" serial PRIMARY KEY NOT NULL,
	"workspace_id" text DEFAULT 'default' NOT NULL,
	"week_start" text NOT NULL,
	"rows_kept" integer NOT NULL,
	"drafts_queued" integer NOT NULL,
	"sends_count" integer NOT NULL,
	"hard_bounces_count" integer NOT NULL,
	"bounce_rate" double precision NOT NULL,
	"replies_count" integer NOT NULL,
	"opt_outs_count" integer NOT NULL,
	"meetings_count" integer NOT NULL,
	"inbound_count" integer NOT NULL,
	"inbound_median_ms" integer,
	"computed_at" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "workspace_secrets" (
	"id" serial PRIMARY KEY NOT NULL,
	"workspace_id" text DEFAULT 'default' NOT NULL,
	"key_name" text NOT NULL,
	"encrypted_value" text NOT NULL,
	"last4" text NOT NULL,
	"updated_at" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "workspace_send_settings" (
	"workspace_id" text PRIMARY KEY NOT NULL,
	"auto_send_enabled" boolean DEFAULT false NOT NULL,
	"timezone" text DEFAULT 'UTC' NOT NULL,
	"send_window_start_hour" integer DEFAULT 9 NOT NULL,
	"send_window_end_hour" integer DEFAULT 17 NOT NULL,
	"weekdays_only" boolean DEFAULT true NOT NULL,
	"min_gap_seconds" integer DEFAULT 180 NOT NULL,
	"max_sends_per_day" integer DEFAULT 20 NOT NULL,
	"bounce_breaker_paused" boolean DEFAULT false NOT NULL,
	"updated_at" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "workspace_state" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "workspace_voice_settings" (
	"workspace_id" text PRIMARY KEY NOT NULL,
	"active_preset" text DEFAULT 'direct_founder' NOT NULL,
	"cta_style" text DEFAULT 'question_only' NOT NULL,
	"lowercase_subject" boolean DEFAULT true NOT NULL,
	"no_exclamation_marks" boolean DEFAULT true NOT NULL,
	"max_words" integer DEFAULT 54 NOT NULL,
	"max_sentences" integer DEFAULT 3 NOT NULL,
	"custom_directives_json" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"extra_banned_phrases_json" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"updated_at" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "workspaces" (
	"id" text PRIMARY KEY NOT NULL,
	"slug" text NOT NULL,
	"name" text NOT NULL,
	"product_name" text NOT NULL,
	"product_url" text,
	"tagline" text,
	"do_not_pitch_json" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"default_owner" text,
	"created_at" text NOT NULL,
	"updated_at" text NOT NULL,
	CONSTRAINT "workspaces_id_slug" CHECK ("workspaces"."id" = "workspaces"."slug"),
	CONSTRAINT "workspaces_name_present" CHECK (length(trim("workspaces"."name")) > 0),
	CONSTRAINT "workspaces_product_name_present" CHECK (length(trim("workspaces"."product_name")) > 0),
	CONSTRAINT "workspaces_created_at_utc" CHECK ("workspaces"."created_at" ~ '^[0-9]{4}-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9]\.[0-9]{3}Z$'),
	CONSTRAINT "workspaces_updated_at_utc" CHECK ("workspaces"."updated_at" ~ '^[0-9]{4}-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9]\.[0-9]{3}Z$')
);
--> statement-breakpoint
ALTER TABLE "accounts" ADD CONSTRAINT "accounts_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "accounts" ADD CONSTRAINT "accounts_raw_log_id_provider_raw_logs_id_fk" FOREIGN KEY ("raw_log_id") REFERENCES "public"."provider_raw_logs"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "api_usage_logs" ADD CONSTRAINT "api_usage_logs_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "api_usage_logs" ADD CONSTRAINT "api_usage_logs_run_id_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."runs"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "approvals" ADD CONSTRAINT "approvals_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "approvals" ADD CONSTRAINT "approvals_draft_id_drafts_id_fk" FOREIGN KEY ("draft_id") REFERENCES "public"."drafts"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "crm_sync_links" ADD CONSTRAINT "crm_sync_links_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "domain_health_checks" ADD CONSTRAINT "domain_health_checks_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "drafts" ADD CONSTRAINT "drafts_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "drafts" ADD CONSTRAINT "drafts_run_id_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."runs"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "drafts" ADD CONSTRAINT "drafts_opportunity_id_outreach_opportunities_id_fk" FOREIGN KEY ("opportunity_id") REFERENCES "public"."outreach_opportunities"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "drafts" ADD CONSTRAINT "drafts_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "drafts" ADD CONSTRAINT "drafts_person_id_people_id_fk" FOREIGN KEY ("person_id") REFERENCES "public"."people"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "drafts" ADD CONSTRAINT "drafts_signal_id_signals_id_fk" FOREIGN KEY ("signal_id") REFERENCES "public"."signals"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "enrichment_attempts" ADD CONSTRAINT "enrichment_attempts_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "enrichment_attempts" ADD CONSTRAINT "enrichment_attempts_run_id_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."runs"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "enrichment_attempts" ADD CONSTRAINT "enrichment_attempts_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "enrichment_attempts" ADD CONSTRAINT "enrichment_attempts_person_id_people_id_fk" FOREIGN KEY ("person_id") REFERENCES "public"."people"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "enrichment_cache" ADD CONSTRAINT "enrichment_cache_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "events" ADD CONSTRAINT "events_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "events" ADD CONSTRAINT "events_run_id_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."runs"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inbound_leads" ADD CONSTRAINT "inbound_leads_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inbound_leads" ADD CONSTRAINT "inbound_leads_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "outreach_opportunities" ADD CONSTRAINT "outreach_opportunities_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "outreach_opportunities" ADD CONSTRAINT "outreach_opportunities_person_id_people_id_fk" FOREIGN KEY ("person_id") REFERENCES "public"."people"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "outreach_opportunities" ADD CONSTRAINT "outreach_opportunities_signal_id_signals_id_fk" FOREIGN KEY ("signal_id") REFERENCES "public"."signals"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "people" ADD CONSTRAINT "people_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "people" ADD CONSTRAINT "people_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "provider_raw_logs" ADD CONSTRAINT "provider_raw_logs_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "provider_raw_logs" ADD CONSTRAINT "provider_raw_logs_run_id_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."runs"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "replies" ADD CONSTRAINT "replies_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "replies" ADD CONSTRAINT "replies_send_id_sends_id_fk" FOREIGN KEY ("send_id") REFERENCES "public"."sends"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "replies" ADD CONSTRAINT "replies_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "replies" ADD CONSTRAINT "replies_person_id_people_id_fk" FOREIGN KEY ("person_id") REFERENCES "public"."people"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "runs" ADD CONSTRAINT "runs_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sender_inboxes" ADD CONSTRAINT "sender_inboxes_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sends" ADD CONSTRAINT "sends_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sends" ADD CONSTRAINT "sends_draft_id_drafts_id_fk" FOREIGN KEY ("draft_id") REFERENCES "public"."drafts"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sends" ADD CONSTRAINT "sends_run_id_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."runs"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sends" ADD CONSTRAINT "sends_sequence_step_id_sequence_steps_id_fk" FOREIGN KEY ("sequence_step_id") REFERENCES "public"."sequence_steps"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sends" ADD CONSTRAINT "sends_sender_inbox_id_sender_inboxes_id_fk" FOREIGN KEY ("sender_inbox_id") REFERENCES "public"."sender_inboxes"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sequence_steps" ADD CONSTRAINT "sequence_steps_sequence_id_sequences_id_fk" FOREIGN KEY ("sequence_id") REFERENCES "public"."sequences"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sequence_steps" ADD CONSTRAINT "sequence_steps_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sequence_steps" ADD CONSTRAINT "sequence_steps_send_id_sends_id_fk" FOREIGN KEY ("send_id") REFERENCES "public"."sends"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sequences" ADD CONSTRAINT "sequences_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sequences" ADD CONSTRAINT "sequences_draft_id_drafts_id_fk" FOREIGN KEY ("draft_id") REFERENCES "public"."drafts"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sequences" ADD CONSTRAINT "sequences_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sequences" ADD CONSTRAINT "sequences_person_id_people_id_fk" FOREIGN KEY ("person_id") REFERENCES "public"."people"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sequences" ADD CONSTRAINT "sequences_sender_inbox_id_sender_inboxes_id_fk" FOREIGN KEY ("sender_inbox_id") REFERENCES "public"."sender_inboxes"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "signals" ADD CONSTRAINT "signals_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "signals" ADD CONSTRAINT "signals_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "signals" ADD CONSTRAINT "signals_raw_log_id_provider_raw_logs_id_fk" FOREIGN KEY ("raw_log_id") REFERENCES "public"."provider_raw_logs"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "suppression" ADD CONSTRAINT "suppression_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "voice_examples" ADD CONSTRAINT "voice_examples_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "voice_examples" ADD CONSTRAINT "voice_examples_source_draft_id_drafts_id_fk" FOREIGN KEY ("source_draft_id") REFERENCES "public"."drafts"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "webhook_deliveries" ADD CONSTRAINT "webhook_deliveries_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "weekly_metrics" ADD CONSTRAINT "weekly_metrics_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_secrets" ADD CONSTRAINT "workspace_secrets_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_send_settings" ADD CONSTRAINT "workspace_send_settings_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_state" ADD CONSTRAINT "workspace_state_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_voice_settings" ADD CONSTRAINT "workspace_voice_settings_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "accounts_workspace_domain_unique" ON "accounts" USING btree ("workspace_id","domain");--> statement-breakpoint
CREATE INDEX "accounts_workspace_idx" ON "accounts" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "api_usage_logs_workspace_idx" ON "api_usage_logs" USING btree ("workspace_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "approvals_draft_unique" ON "approvals" USING btree ("draft_id");--> statement-breakpoint
CREATE UNIQUE INDEX "crm_sync_links_unique" ON "crm_sync_links" USING btree ("workspace_id","provider","entity_type","local_id");--> statement-breakpoint
CREATE INDEX "crm_sync_links_workspace_idx" ON "crm_sync_links" USING btree ("workspace_id","provider","entity_type");--> statement-breakpoint
CREATE INDEX "domain_health_checks_workspace_domain_idx" ON "domain_health_checks" USING btree ("workspace_id","domain","checked_at");--> statement-breakpoint
CREATE UNIQUE INDEX "drafts_active_opportunity_unique" ON "drafts" USING btree ("opportunity_id") WHERE "drafts"."status" <> 'dropped';--> statement-breakpoint
CREATE INDEX "drafts_status_idx" ON "drafts" USING btree ("status");--> statement-breakpoint
CREATE INDEX "drafts_run_idx" ON "drafts" USING btree ("run_id");--> statement-breakpoint
CREATE INDEX "drafts_account_idx" ON "drafts" USING btree ("account_id");--> statement-breakpoint
CREATE INDEX "drafts_workspace_idx" ON "drafts" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "enrichment_attempts_person_idx" ON "enrichment_attempts" USING btree ("person_id");--> statement-breakpoint
CREATE INDEX "enrichment_attempts_account_idx" ON "enrichment_attempts" USING btree ("account_id");--> statement-breakpoint
CREATE INDEX "enrichment_attempts_run_idx" ON "enrichment_attempts" USING btree ("run_id");--> statement-breakpoint
CREATE UNIQUE INDEX "enrichment_cache_key_unique" ON "enrichment_cache" USING btree ("workspace_id","cache_kind","normalized_key");--> statement-breakpoint
CREATE INDEX "events_outcome_idx" ON "events" USING btree ("outcome");--> statement-breakpoint
CREATE INDEX "events_run_idx" ON "events" USING btree ("run_id");--> statement-breakpoint
CREATE INDEX "events_entity_idx" ON "events" USING btree ("entity_type","entity_id");--> statement-breakpoint
CREATE INDEX "events_workspace_idx" ON "events" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "inbound_leads_email_idx" ON "inbound_leads" USING btree ("email","received_at");--> statement-breakpoint
CREATE INDEX "inbound_leads_workspace_idx" ON "inbound_leads" USING btree ("workspace_id");--> statement-breakpoint
CREATE UNIQUE INDEX "outreach_opportunities_dedupe_unique" ON "outreach_opportunities" USING btree ("person_id","signal_id","source_url");--> statement-breakpoint
CREATE INDEX "outreach_opportunities_workspace_idx" ON "outreach_opportunities" USING btree ("workspace_id");--> statement-breakpoint
CREATE UNIQUE INDEX "people_workspace_person_key_unique" ON "people" USING btree ("workspace_id","person_key");--> statement-breakpoint
CREATE UNIQUE INDEX "people_account_profile_unique" ON "people" USING btree ("account_id","profile_url");--> statement-breakpoint
CREATE UNIQUE INDEX "people_account_name_unique" ON "people" USING btree ("account_id",lower(trim("name")));--> statement-breakpoint
CREATE UNIQUE INDEX "people_workspace_email_unique" ON "people" USING btree ("workspace_id","email");--> statement-breakpoint
CREATE UNIQUE INDEX "people_workspace_profile_url_unique" ON "people" USING btree ("workspace_id","profile_url");--> statement-breakpoint
CREATE INDEX "people_account_idx" ON "people" USING btree ("account_id");--> statement-breakpoint
CREATE INDEX "people_workspace_idx" ON "people" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "provider_raw_logs_run_idx" ON "provider_raw_logs" USING btree ("run_id");--> statement-breakpoint
CREATE INDEX "provider_raw_logs_query_idx" ON "provider_raw_logs" USING btree ("query_or_domain");--> statement-breakpoint
CREATE INDEX "replies_send_idx" ON "replies" USING btree ("send_id");--> statement-breakpoint
CREATE UNIQUE INDEX "replies_terminal_unique" ON "replies" USING btree ("send_id","outcome") WHERE "replies"."outcome" IN ('opt_out', 'hard_bounce');--> statement-breakpoint
CREATE INDEX "runs_workspace_idx" ON "runs" USING btree ("workspace_id");--> statement-breakpoint
CREATE UNIQUE INDEX "sender_inboxes_workspace_email_unique" ON "sender_inboxes" USING btree ("workspace_id","email");--> statement-breakpoint
CREATE INDEX "sender_inboxes_workspace_status_idx" ON "sender_inboxes" USING btree ("workspace_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "sends_draft_legacy_unique" ON "sends" USING btree ("draft_id") WHERE "sends"."sequence_step_id" IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "sends_sequence_step_unique" ON "sends" USING btree ("sequence_step_id") WHERE "sends"."sequence_step_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "sends_sent_at_idx" ON "sends" USING btree ("sent_at");--> statement-breakpoint
CREATE UNIQUE INDEX "sequence_steps_sequence_number_unique" ON "sequence_steps" USING btree ("sequence_id","step_number");--> statement-breakpoint
CREATE INDEX "sequence_steps_due_idx" ON "sequence_steps" USING btree ("workspace_id","status","scheduled_for");--> statement-breakpoint
CREATE UNIQUE INDEX "sequences_draft_unique" ON "sequences" USING btree ("draft_id");--> statement-breakpoint
CREATE INDEX "sequences_workspace_status_idx" ON "sequences" USING btree ("workspace_id","status");--> statement-breakpoint
CREATE INDEX "sequences_person_idx" ON "sequences" USING btree ("workspace_id","person_id");--> statement-breakpoint
CREATE UNIQUE INDEX "signals_workspace_signal_key_unique" ON "signals" USING btree ("workspace_id","signal_key");--> statement-breakpoint
CREATE UNIQUE INDEX "signals_dedupe_unique" ON "signals" USING btree ("account_id","source_url","signal_type");--> statement-breakpoint
CREATE INDEX "signals_workspace_idx" ON "signals" USING btree ("workspace_id");--> statement-breakpoint
CREATE UNIQUE INDEX "suppression_workspace_type_value_unique" ON "suppression" USING btree ("workspace_id","type","value");--> statement-breakpoint
CREATE INDEX "suppression_workspace_idx" ON "suppression" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "voice_examples_workspace_kind_idx" ON "voice_examples" USING btree ("workspace_id","kind","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "voice_examples_source_draft_unique" ON "voice_examples" USING btree ("workspace_id","kind","source_draft_id") WHERE "voice_examples"."source_draft_id" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "webhook_deliveries_key_unique" ON "webhook_deliveries" USING btree ("delivery_key");--> statement-breakpoint
CREATE UNIQUE INDEX "weekly_metrics_workspace_week_unique" ON "weekly_metrics" USING btree ("workspace_id","week_start");--> statement-breakpoint
CREATE UNIQUE INDEX "workspace_secrets_key_unique" ON "workspace_secrets" USING btree ("workspace_id","key_name");--> statement-breakpoint
CREATE UNIQUE INDEX "workspaces_slug_unique" ON "workspaces" USING btree ("slug");