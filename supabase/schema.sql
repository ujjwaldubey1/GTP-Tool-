-- GTM Agent Supabase schema. Paste into the SQL Editor on an empty project,
-- or apply drizzle-pg migrations with DIRECT_URL. Safe to re-run.
-- Runtime still uses SQLite until the repository is moved to Postgres.

CREATE TABLE IF NOT EXISTS "accounts" (
	"id" serial PRIMARY KEY NOT NULL,
	"workspace_id" text DEFAULT 'default' NOT NULL,
	"domain" text NOT NULL,
	"name" text NOT NULL,
	"segment" text,
	"status" text DEFAULT 'new' NOT NULL,
	"source_url" text NOT NULL,
	"source_date" text NOT NULL,
	"checked_at" timestamptz NOT NULL,
	"created_at" timestamptz NOT NULL,
	"updated_at" timestamptz NOT NULL,
	"icp_fit_score" integer,
	"icp_fit_reasoning" text,
	"raw_log_id" integer,
	"qualification_status" text,
	"qualification_score" integer,
	"qualification_reasons_json" jsonb,
	"qualified_at" timestamptz,
	CONSTRAINT "accounts_domain_normalized" CHECK ("accounts"."domain" = lower("accounts"."domain") AND "accounts"."domain" LIKE '_%._%' AND "accounts"."domain" NOT LIKE 'www.%'),
	CONSTRAINT "accounts_name_present" CHECK (length(trim("accounts"."name")) > 0),
	CONSTRAINT "accounts_status_valid" CHECK ("accounts"."status" IN ('new', 'qualified', 'held', 'disqualified')),
	CONSTRAINT "accounts_source_url_valid" CHECK (("accounts"."source_url" LIKE 'http://_%' OR "accounts"."source_url" LIKE 'https://_%')),
	CONSTRAINT "accounts_source_date_valid" CHECK ("accounts"."source_date" ~ '^[0-9]{4}-[0-1][0-9]-[0-3][0-9]$')
);

CREATE TABLE IF NOT EXISTS "api_usage_logs" (
	"id" serial PRIMARY KEY NOT NULL,
	"workspace_id" text DEFAULT 'default' NOT NULL,
	"run_id" integer,
	"provider" text NOT NULL,
	"operation" text NOT NULL,
	"outcome" text NOT NULL,
	"estimated_cost_usd" numeric(12, 6) DEFAULT '0' NOT NULL,
	"saved_cost_usd" numeric(12, 6) DEFAULT '0' NOT NULL,
	"created_at" timestamptz NOT NULL
);

CREATE TABLE IF NOT EXISTS "approvals" (
	"id" serial PRIMARY KEY NOT NULL,
	"workspace_id" text DEFAULT 'default' NOT NULL,
	"draft_id" integer NOT NULL,
	"decision" text NOT NULL,
	"approver_name" text NOT NULL,
	"reason" text,
	"edited_subject" text,
	"edited_body" text,
	"decided_at" timestamptz NOT NULL,
	CONSTRAINT "approvals_decision_valid" CHECK ("approvals"."decision" IN ('approved', 'rejected')),
	CONSTRAINT "approvals_approver_named" CHECK (length(trim("approvals"."approver_name")) >= 2 AND lower(trim("approvals"."approver_name")) NOT IN ('operator', 'cli', 'system', 'agent', 'auto', 'unknown', 'admin', 'bot', 'ai'))
);

CREATE TABLE IF NOT EXISTS "brain_document_revisions" (
	"id" serial PRIMARY KEY NOT NULL,
	"workspace_id" text DEFAULT 'default' NOT NULL,
	"filename" text NOT NULL,
	"version" integer NOT NULL,
	"content" text NOT NULL,
	"diff_summary" text NOT NULL,
	"updated_by" text NOT NULL,
	"created_at" timestamptz NOT NULL,
	CONSTRAINT "brain_document_revisions_filename_valid" CHECK ("brain_document_revisions"."filename" IN ('icp.md', 'signals.md', 'personas.md', 'proof.md', 'voice.md', 'suppression.md')),
	CONSTRAINT "brain_document_revisions_version_valid" CHECK ("brain_document_revisions"."version" >= 1)
);

CREATE TABLE IF NOT EXISTS "brain_documents" (
	"id" serial PRIMARY KEY NOT NULL,
	"workspace_id" text DEFAULT 'default' NOT NULL,
	"filename" text NOT NULL,
	"content" text NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"updated_by" text NOT NULL,
	"updated_at" timestamptz NOT NULL,
	CONSTRAINT "brain_documents_filename_valid" CHECK ("brain_documents"."filename" IN ('icp.md', 'signals.md', 'personas.md', 'proof.md', 'voice.md', 'suppression.md')),
	CONSTRAINT "brain_documents_version_valid" CHECK ("brain_documents"."version" >= 1)
);

CREATE TABLE IF NOT EXISTS "crm_sync_links" (
	"id" serial PRIMARY KEY NOT NULL,
	"workspace_id" text DEFAULT 'default' NOT NULL,
	"provider" text NOT NULL,
	"entity_type" text NOT NULL,
	"local_id" integer NOT NULL,
	"remote_id" text NOT NULL,
	"remote_stage" text,
	"status" text NOT NULL,
	"last_error" text,
	"last_synced_at" timestamptz NOT NULL,
	"created_at" timestamptz NOT NULL,
	CONSTRAINT "crm_sync_links_provider_valid" CHECK ("crm_sync_links"."provider" IN ('hubspot', 'attio', 'dry_run')),
	CONSTRAINT "crm_sync_links_entity_valid" CHECK ("crm_sync_links"."entity_type" IN ('account', 'person', 'send', 'reply')),
	CONSTRAINT "crm_sync_links_status_valid" CHECK ("crm_sync_links"."status" IN ('synced', 'error', 'dry_run'))
);

CREATE TABLE IF NOT EXISTS "domain_health_checks" (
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
	"checked_at" timestamptz NOT NULL
);

CREATE TABLE IF NOT EXISTS "drafts" (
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
	"created_at" timestamptz NOT NULL,
	CONSTRAINT "drafts_status_valid" CHECK ("drafts"."status" IN ('pending_review', 'approved', 'rejected', 'sent', 'dropped')),
	CONSTRAINT "drafts_provider_present" CHECK (length(trim("drafts"."provider_name")) > 0 AND length(trim("drafts"."model_name")) > 0),
	CONSTRAINT "drafts_style_preset_valid" CHECK ("drafts"."style_preset" IN ('direct_founder', 'technical_peer', 'consultative_exec', 'short_punchy')),
	CONSTRAINT "drafts_word_cap" CHECK ("drafts"."word_count" IS NULL OR "drafts"."word_count" BETWEEN 1 AND 75)
);

CREATE TABLE IF NOT EXISTS "enrichment_attempts" (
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
	"created_at" timestamptz NOT NULL,
	CONSTRAINT "enrichment_attempts_stage_valid" CHECK ("enrichment_attempts"."stage" IN ('people_discovery', 'email_finder', 'email_verifier')),
	CONSTRAINT "enrichment_attempts_status_valid" CHECK ("enrichment_attempts"."status" IN ('hit', 'miss', 'skipped', 'error', 'cap_reached')),
	CONSTRAINT "enrichment_attempts_provider_present" CHECK (length(trim("enrichment_attempts"."provider_name")) > 0)
);

CREATE TABLE IF NOT EXISTS "enrichment_cache" (
	"id" serial PRIMARY KEY NOT NULL,
	"workspace_id" text DEFAULT 'default' NOT NULL,
	"cache_kind" text NOT NULL,
	"normalized_key" text NOT NULL,
	"provider_name" text NOT NULL,
	"payload_json" jsonb NOT NULL,
	"fetched_at" timestamptz NOT NULL,
	"expires_at" timestamptz NOT NULL
);

CREATE TABLE IF NOT EXISTS "events" (
	"id" serial PRIMARY KEY NOT NULL,
	"workspace_id" text DEFAULT 'default' NOT NULL,
	"timestamp" timestamptz NOT NULL,
	"run_id" integer,
	"entity_type" text NOT NULL,
	"entity_id" integer,
	"action" text NOT NULL,
	"outcome" text NOT NULL,
	"actor" text NOT NULL,
	"details" jsonb NOT NULL
);

CREATE TABLE IF NOT EXISTS "inbound_leads" (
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
	"received_at" timestamptz NOT NULL,
	"completed_at" timestamptz,
	CONSTRAINT "inbound_leads_status_valid" CHECK ("inbound_leads"."status" IN ('received', 'enriched', 'routed', 'fallback_human', 'duplicate'))
);

CREATE TABLE IF NOT EXISTS "outreach_opportunities" (
	"id" serial PRIMARY KEY NOT NULL,
	"workspace_id" text DEFAULT 'default' NOT NULL,
	"person_id" integer NOT NULL,
	"signal_id" integer NOT NULL,
	"source_url" text NOT NULL,
	"status" text DEFAULT 'held' NOT NULL,
	"created_at" timestamptz NOT NULL,
	CONSTRAINT "outreach_opportunities_source_url_valid" CHECK (("outreach_opportunities"."source_url" LIKE 'http://_%' OR "outreach_opportunities"."source_url" LIKE 'https://_%')),
	CONSTRAINT "outreach_opportunities_status_valid" CHECK ("outreach_opportunities"."status" IN ('queued', 'held'))
);

CREATE TABLE IF NOT EXISTS "people" (
	"id" serial PRIMARY KEY NOT NULL,
	"workspace_id" text DEFAULT 'default' NOT NULL,
	"person_key" text NOT NULL,
	"account_id" integer NOT NULL,
	"name" text NOT NULL,
	"title" text,
	"profile_url" text,
	"email" text,
	"email_verification_status" text DEFAULT 'unchecked' NOT NULL,
	"verified_at" timestamptz,
	"source_url" text NOT NULL,
	"checked_at" timestamptz NOT NULL,
	"email_source" text,
	"email_found_at" timestamptz,
	"dropped_email" text,
	"dropped_at" timestamptz,
	CONSTRAINT "people_key_present" CHECK (length(trim("people"."person_key")) > 0),
	CONSTRAINT "people_name_present" CHECK (length(trim("people"."name")) > 0),
	CONSTRAINT "people_profile_url_valid" CHECK ("people"."profile_url" IS NULL OR ("people"."profile_url" LIKE 'http://_%' OR "people"."profile_url" LIKE 'https://_%')),
	CONSTRAINT "people_email_normalized" CHECK ("people"."email" IS NULL OR ("people"."email" = lower("people"."email") AND "people"."email" LIKE '_%@_%._%')),
	CONSTRAINT "people_verification_valid" CHECK ("people"."email_verification_status" IN ('valid', 'catch_all', 'invalid', 'unknown', 'unchecked')),
	CONSTRAINT "people_source_url_valid" CHECK (("people"."source_url" LIKE 'http://_%' OR "people"."source_url" LIKE 'https://_%'))
);

CREATE TABLE IF NOT EXISTS "provider_raw_logs" (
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
	"created_at" timestamptz NOT NULL,
	CONSTRAINT "provider_raw_logs_provider_present" CHECK (length(trim("provider_raw_logs"."provider")) > 0),
	CONSTRAINT "provider_raw_logs_operation_valid" CHECK ("provider_raw_logs"."operation" IN ('discover_accounts', 'find_signals', 'inbound_lookup', 'monitor_webhook'))
);

CREATE TABLE IF NOT EXISTS "replies" (
	"id" serial PRIMARY KEY NOT NULL,
	"workspace_id" text DEFAULT 'default' NOT NULL,
	"send_id" integer NOT NULL,
	"account_id" integer NOT NULL,
	"person_id" integer NOT NULL,
	"outcome" text NOT NULL,
	"notes" text,
	"received_at" timestamptz NOT NULL,
	"logged_at" timestamptz NOT NULL,
	CONSTRAINT "replies_outcome_valid" CHECK ("replies"."outcome" IN ('positive_meeting', 'interested', 'neutral', 'not_interested', 'opt_out', 'hard_bounce'))
);

CREATE TABLE IF NOT EXISTS "runs" (
	"id" serial PRIMARY KEY NOT NULL,
	"workspace_id" text DEFAULT 'default' NOT NULL,
	"kind" text NOT NULL,
	"status" text DEFAULT 'running' NOT NULL,
	"started_at" timestamptz NOT NULL,
	"ended_at" timestamptz,
	"created_count" integer DEFAULT 0 NOT NULL,
	"duplicate_count" integer DEFAULT 0 NOT NULL,
	"rejected_count" integer DEFAULT 0 NOT NULL,
	"suppressed_count" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "runs_kind_valid" CHECK ("runs"."kind" IN ('csv_import', 'demo_seed', 'discovery', 'enrichment', 'qualification', 'drafting', 'sending', 'inbound', 'webhook', 'monday')),
	CONSTRAINT "runs_status_valid" CHECK ("runs"."status" IN ('running', 'completed', 'failed')),
	CONSTRAINT "runs_counts_non_negative" CHECK ("runs"."created_count" >= 0 AND "runs"."duplicate_count" >= 0 AND "runs"."rejected_count" >= 0 AND "runs"."suppressed_count" >= 0)
);

CREATE TABLE IF NOT EXISTS "sender_inboxes" (
	"id" serial PRIMARY KEY NOT NULL,
	"workspace_id" text DEFAULT 'default' NOT NULL,
	"email" text NOT NULL,
	"domain" text NOT NULL,
	"display_name" text NOT NULL,
	"provider_kind" text NOT NULL,
	"status" text NOT NULL,
	"warmup_started_at" timestamptz,
	"base_daily_cap" integer DEFAULT 5 NOT NULL,
	"ramp_step_per_day" integer DEFAULT 3 NOT NULL,
	"max_daily_cap" integer DEFAULT 20 NOT NULL,
	"sends_total" integer DEFAULT 0 NOT NULL,
	"hard_bounces_total" integer DEFAULT 0 NOT NULL,
	"last_sent_at" timestamptz,
	"created_at" timestamptz NOT NULL,
	"updated_at" timestamptz NOT NULL,
	CONSTRAINT "sender_inboxes_provider_valid" CHECK ("sender_inboxes"."provider_kind" IN ('resend', 'smtp', 'dry_run')),
	CONSTRAINT "sender_inboxes_status_valid" CHECK ("sender_inboxes"."status" IN ('active', 'warming', 'paused_bounce', 'paused_manual'))
);

CREATE TABLE IF NOT EXISTS "sends" (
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
	"sent_at" timestamptz NOT NULL,
	"sequence_step_id" integer,
	"sender_inbox_id" integer,
	CONSTRAINT "sends_mode_valid" CHECK ("sends"."mode" IN ('dry_run', 'live')),
	CONSTRAINT "sends_status_valid" CHECK ("sends"."status" IN ('sent', 'dry_run_logged', 'failed')),
	CONSTRAINT "sends_unsubscribe_present" CHECK (position('Reply ''stop'' anytime and I won''t follow up.' in "sends"."final_body") > 0)
);

CREATE TABLE IF NOT EXISTS "sequence_steps" (
	"id" serial PRIMARY KEY NOT NULL,
	"sequence_id" integer NOT NULL,
	"workspace_id" text DEFAULT 'default' NOT NULL,
	"step_number" integer NOT NULL,
	"delay_days" integer NOT NULL,
	"subject" text NOT NULL,
	"body" text NOT NULL,
	"scheduled_for" timestamptz NOT NULL,
	"status" text NOT NULL,
	"send_id" integer,
	"sent_at" timestamptz,
	"created_at" timestamptz NOT NULL,
	CONSTRAINT "sequence_steps_number_valid" CHECK ("sequence_steps"."step_number" BETWEEN 1 AND 3),
	CONSTRAINT "sequence_steps_status_valid" CHECK ("sequence_steps"."status" IN ('scheduled', 'sent', 'dry_run_logged', 'failed', 'canceled_on_reply', 'canceled_on_bounce', 'canceled_on_suppression', 'canceled_manual'))
);

CREATE TABLE IF NOT EXISTS "sequences" (
	"id" serial PRIMARY KEY NOT NULL,
	"workspace_id" text DEFAULT 'default' NOT NULL,
	"draft_id" integer NOT NULL,
	"account_id" integer NOT NULL,
	"person_id" integer NOT NULL,
	"status" text NOT NULL,
	"approver_name" text NOT NULL,
	"approved_at" timestamptz NOT NULL,
	"created_at" timestamptz NOT NULL,
	"updated_at" timestamptz NOT NULL,
	"sender_inbox_id" integer,
	CONSTRAINT "sequences_status_valid" CHECK ("sequences"."status" IN ('active', 'paused', 'completed', 'canceled_on_reply', 'canceled_on_bounce', 'canceled_on_suppression', 'canceled_manual'))
);

CREATE TABLE IF NOT EXISTS "sessions" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" integer NOT NULL,
	"token_hash" text NOT NULL,
	"active_workspace_id" text,
	"expires_at" timestamptz NOT NULL,
	"created_at" timestamptz NOT NULL,
	CONSTRAINT "sessions_token_hash_present" CHECK (length(trim("sessions"."token_hash")) = 64)
);

CREATE TABLE IF NOT EXISTS "signals" (
	"id" serial PRIMARY KEY NOT NULL,
	"workspace_id" text DEFAULT 'default' NOT NULL,
	"signal_key" text NOT NULL,
	"account_id" integer NOT NULL,
	"signal_type" text NOT NULL,
	"description" text NOT NULL,
	"source_url" text NOT NULL,
	"signal_date" text NOT NULL,
	"checked_at" timestamptz NOT NULL,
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
	CONSTRAINT "signals_source_url_valid" CHECK ("signals"."source_url" ~ '^https?://'),
	CONSTRAINT "signals_signal_date_valid" CHECK ("signals"."signal_date" ~ '^[0-9]{4}-[0-1][0-9]-[0-3][0-9]$')
);

CREATE TABLE IF NOT EXISTS "suppression" (
	"id" serial PRIMARY KEY NOT NULL,
	"workspace_id" text DEFAULT 'default' NOT NULL,
	"type" text NOT NULL,
	"value" text NOT NULL,
	"reason" text NOT NULL,
	"added_by" text NOT NULL,
	"created_at" timestamptz NOT NULL,
	CONSTRAINT "suppression_type_valid" CHECK ("suppression"."type" IN ('domain', 'email')),
	CONSTRAINT "suppression_value_normalized" CHECK (length(trim("suppression"."value")) > 0 AND "suppression"."value" = lower("suppression"."value")),
	CONSTRAINT "suppression_reason_present" CHECK (length(trim("suppression"."reason")) > 0),
	CONSTRAINT "suppression_added_by_present" CHECK (length(trim("suppression"."added_by")) > 0)
);

CREATE TABLE IF NOT EXISTS "users" (
	"id" serial PRIMARY KEY NOT NULL,
	"email" text NOT NULL,
	"name" text NOT NULL,
	"password_hash" text NOT NULL,
	"created_at" timestamptz NOT NULL,
	CONSTRAINT "users_email_lower" CHECK ("users"."email" = lower("users"."email")),
	CONSTRAINT "users_email_present" CHECK (length(trim("users"."email")) > 0),
	CONSTRAINT "users_name_present" CHECK (length(trim("users"."name")) > 0),
	CONSTRAINT "users_password_hash_present" CHECK (length(trim("users"."password_hash")) > 0)
);

CREATE TABLE IF NOT EXISTS "voice_examples" (
	"id" serial PRIMARY KEY NOT NULL,
	"workspace_id" text DEFAULT 'default' NOT NULL,
	"kind" text NOT NULL,
	"style_preset" text NOT NULL,
	"subject" text NOT NULL,
	"body" text NOT NULL,
	"reason" text NOT NULL,
	"source_draft_id" integer,
	"source_reply_outcome" text,
	"created_at" timestamptz NOT NULL
);

CREATE TABLE IF NOT EXISTS "webhook_deliveries" (
	"id" serial PRIMARY KEY NOT NULL,
	"workspace_id" text DEFAULT 'default' NOT NULL,
	"delivery_key" text NOT NULL,
	"provider" text DEFAULT 'exa_monitor' NOT NULL,
	"status" text NOT NULL,
	"items_received" integer DEFAULT 0 NOT NULL,
	"signals_created" integer DEFAULT 0 NOT NULL,
	"signals_rejected" integer DEFAULT 0 NOT NULL,
	"received_at" timestamptz NOT NULL
);

CREATE TABLE IF NOT EXISTS "weekly_metrics" (
	"id" serial PRIMARY KEY NOT NULL,
	"workspace_id" text DEFAULT 'default' NOT NULL,
	"week_start" text NOT NULL,
	"rows_kept" integer NOT NULL,
	"drafts_queued" integer NOT NULL,
	"sends_count" integer NOT NULL,
	"hard_bounces_count" integer NOT NULL,
	"bounce_rate" numeric(6, 4) NOT NULL,
	"replies_count" integer NOT NULL,
	"opt_outs_count" integer NOT NULL,
	"meetings_count" integer NOT NULL,
	"inbound_count" integer NOT NULL,
	"inbound_median_ms" integer,
	"computed_at" timestamptz NOT NULL
);

CREATE TABLE IF NOT EXISTS "workspace_members" (
	"id" serial PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"user_id" integer NOT NULL,
	"role" text NOT NULL,
	"created_at" timestamptz NOT NULL,
	CONSTRAINT "workspace_members_role_valid" CHECK ("workspace_members"."role" IN ('owner', 'member'))
);

CREATE TABLE IF NOT EXISTS "workspace_plans" (
	"workspace_id" text PRIMARY KEY NOT NULL,
	"plan_tier" text NOT NULL,
	"status" text NOT NULL,
	"stripe_customer_id" text,
	"stripe_subscription_id" text,
	"monthly_enrichment_limit" integer NOT NULL,
	"monthly_draft_limit" integer NOT NULL,
	"monthly_send_limit" integer NOT NULL,
	"allow_live_send" boolean NOT NULL,
	"updated_at" timestamptz NOT NULL,
	CONSTRAINT "workspace_plans_tier_valid" CHECK ("workspace_plans"."plan_tier" IN ('free', 'byok_pro', 'managed_growth')),
	CONSTRAINT "workspace_plans_status_valid" CHECK ("workspace_plans"."status" IN ('active', 'past_due', 'canceled')),
	CONSTRAINT "workspace_plans_enrichment_limit" CHECK ("workspace_plans"."monthly_enrichment_limit" >= 0),
	CONSTRAINT "workspace_plans_draft_limit" CHECK ("workspace_plans"."monthly_draft_limit" >= 0),
	CONSTRAINT "workspace_plans_send_limit" CHECK ("workspace_plans"."monthly_send_limit" >= 0)
);

CREATE TABLE IF NOT EXISTS "workspace_secrets" (
	"id" serial PRIMARY KEY NOT NULL,
	"workspace_id" text DEFAULT 'default' NOT NULL,
	"key_name" text NOT NULL,
	"encrypted_value" text NOT NULL,
	"last4" text NOT NULL,
	"updated_at" timestamptz NOT NULL
);

CREATE TABLE IF NOT EXISTS "workspace_send_settings" (
	"workspace_id" text PRIMARY KEY NOT NULL,
	"auto_send_enabled" boolean DEFAULT false NOT NULL,
	"timezone" text DEFAULT 'UTC' NOT NULL,
	"send_window_start_hour" integer DEFAULT 9 NOT NULL,
	"send_window_end_hour" integer DEFAULT 17 NOT NULL,
	"weekdays_only" boolean DEFAULT true NOT NULL,
	"min_gap_seconds" integer DEFAULT 180 NOT NULL,
	"max_sends_per_day" integer DEFAULT 20 NOT NULL,
	"bounce_breaker_paused" boolean DEFAULT false NOT NULL,
	"updated_at" timestamptz NOT NULL,
	CONSTRAINT "workspace_send_settings_daily_cap" CHECK ("workspace_send_settings"."max_sends_per_day" <= 100)
);

CREATE TABLE IF NOT EXISTS "workspace_state" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL
);

CREATE TABLE IF NOT EXISTS "workspace_voice_settings" (
	"workspace_id" text PRIMARY KEY NOT NULL,
	"active_preset" text DEFAULT 'direct_founder' NOT NULL,
	"cta_style" text DEFAULT 'question_only' NOT NULL,
	"lowercase_subject" boolean DEFAULT true NOT NULL,
	"no_exclamation_marks" boolean DEFAULT true NOT NULL,
	"max_words" integer DEFAULT 54 NOT NULL,
	"max_sentences" integer DEFAULT 3 NOT NULL,
	"custom_directives_json" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"extra_banned_phrases_json" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"updated_at" timestamptz NOT NULL,
	CONSTRAINT "workspace_voice_settings_max_words" CHECK ("workspace_voice_settings"."max_words" <= 75),
	CONSTRAINT "workspace_voice_settings_max_sentences" CHECK ("workspace_voice_settings"."max_sentences" <= 4)
);

CREATE TABLE IF NOT EXISTS "workspaces" (
	"id" text PRIMARY KEY NOT NULL,
	"slug" text NOT NULL,
	"name" text NOT NULL,
	"product_name" text NOT NULL,
	"product_url" text,
	"tagline" text,
	"do_not_pitch_json" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"default_owner" text,
	"onboarding_completed" boolean DEFAULT false NOT NULL,
	"created_at" timestamptz NOT NULL,
	"updated_at" timestamptz NOT NULL,
	CONSTRAINT "workspaces_id_slug" CHECK ("workspaces"."id" = "workspaces"."slug"),
	CONSTRAINT "workspaces_name_present" CHECK (length(trim("workspaces"."name")) > 0),
	CONSTRAINT "workspaces_product_name_present" CHECK (length(trim("workspaces"."product_name")) > 0)
);

DO $$
BEGIN
  ALTER TABLE "workspaces" ADD COLUMN IF NOT EXISTS "onboarding_completed" boolean DEFAULT false NOT NULL;
EXCEPTION
  WHEN duplicate_column THEN NULL;
END $$;

UPDATE "inbound_leads" SET "route_bucket" = 'icp_priority' WHERE "route_bucket" = 'web3_audit_priority';
UPDATE "inbound_leads" SET "route_bucket" = 'specialist_review' WHERE "route_bucket" = 'security_review';

DO $$
BEGIN
  ALTER TABLE "accounts" ADD CONSTRAINT "accounts_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  ALTER TABLE "accounts" ADD CONSTRAINT "accounts_raw_log_id_provider_raw_logs_id_fk" FOREIGN KEY ("raw_log_id") REFERENCES "public"."provider_raw_logs"("id") ON DELETE restrict ON UPDATE no action;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  ALTER TABLE "api_usage_logs" ADD CONSTRAINT "api_usage_logs_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  ALTER TABLE "api_usage_logs" ADD CONSTRAINT "api_usage_logs_run_id_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."runs"("id") ON DELETE restrict ON UPDATE no action;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  ALTER TABLE "approvals" ADD CONSTRAINT "approvals_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  ALTER TABLE "approvals" ADD CONSTRAINT "approvals_draft_id_drafts_id_fk" FOREIGN KEY ("draft_id") REFERENCES "public"."drafts"("id") ON DELETE restrict ON UPDATE no action;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  ALTER TABLE "brain_document_revisions" ADD CONSTRAINT "brain_document_revisions_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  ALTER TABLE "brain_documents" ADD CONSTRAINT "brain_documents_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  ALTER TABLE "crm_sync_links" ADD CONSTRAINT "crm_sync_links_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  ALTER TABLE "domain_health_checks" ADD CONSTRAINT "domain_health_checks_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  ALTER TABLE "drafts" ADD CONSTRAINT "drafts_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  ALTER TABLE "drafts" ADD CONSTRAINT "drafts_run_id_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."runs"("id") ON DELETE restrict ON UPDATE no action;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  ALTER TABLE "drafts" ADD CONSTRAINT "drafts_opportunity_id_outreach_opportunities_id_fk" FOREIGN KEY ("opportunity_id") REFERENCES "public"."outreach_opportunities"("id") ON DELETE restrict ON UPDATE no action;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  ALTER TABLE "drafts" ADD CONSTRAINT "drafts_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE restrict ON UPDATE no action;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  ALTER TABLE "drafts" ADD CONSTRAINT "drafts_person_id_people_id_fk" FOREIGN KEY ("person_id") REFERENCES "public"."people"("id") ON DELETE restrict ON UPDATE no action;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  ALTER TABLE "drafts" ADD CONSTRAINT "drafts_signal_id_signals_id_fk" FOREIGN KEY ("signal_id") REFERENCES "public"."signals"("id") ON DELETE restrict ON UPDATE no action;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  ALTER TABLE "enrichment_attempts" ADD CONSTRAINT "enrichment_attempts_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  ALTER TABLE "enrichment_attempts" ADD CONSTRAINT "enrichment_attempts_run_id_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."runs"("id") ON DELETE restrict ON UPDATE no action;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  ALTER TABLE "enrichment_attempts" ADD CONSTRAINT "enrichment_attempts_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE restrict ON UPDATE no action;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  ALTER TABLE "enrichment_attempts" ADD CONSTRAINT "enrichment_attempts_person_id_people_id_fk" FOREIGN KEY ("person_id") REFERENCES "public"."people"("id") ON DELETE restrict ON UPDATE no action;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  ALTER TABLE "enrichment_cache" ADD CONSTRAINT "enrichment_cache_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  ALTER TABLE "events" ADD CONSTRAINT "events_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  ALTER TABLE "events" ADD CONSTRAINT "events_run_id_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."runs"("id") ON DELETE restrict ON UPDATE no action;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  ALTER TABLE "inbound_leads" ADD CONSTRAINT "inbound_leads_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  ALTER TABLE "inbound_leads" ADD CONSTRAINT "inbound_leads_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE restrict ON UPDATE no action;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  ALTER TABLE "outreach_opportunities" ADD CONSTRAINT "outreach_opportunities_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  ALTER TABLE "outreach_opportunities" ADD CONSTRAINT "outreach_opportunities_person_id_people_id_fk" FOREIGN KEY ("person_id") REFERENCES "public"."people"("id") ON DELETE restrict ON UPDATE no action;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  ALTER TABLE "outreach_opportunities" ADD CONSTRAINT "outreach_opportunities_signal_id_signals_id_fk" FOREIGN KEY ("signal_id") REFERENCES "public"."signals"("id") ON DELETE restrict ON UPDATE no action;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  ALTER TABLE "people" ADD CONSTRAINT "people_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  ALTER TABLE "people" ADD CONSTRAINT "people_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE restrict ON UPDATE no action;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  ALTER TABLE "provider_raw_logs" ADD CONSTRAINT "provider_raw_logs_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  ALTER TABLE "provider_raw_logs" ADD CONSTRAINT "provider_raw_logs_run_id_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."runs"("id") ON DELETE restrict ON UPDATE no action;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  ALTER TABLE "replies" ADD CONSTRAINT "replies_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  ALTER TABLE "replies" ADD CONSTRAINT "replies_send_id_sends_id_fk" FOREIGN KEY ("send_id") REFERENCES "public"."sends"("id") ON DELETE restrict ON UPDATE no action;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  ALTER TABLE "replies" ADD CONSTRAINT "replies_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE restrict ON UPDATE no action;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  ALTER TABLE "replies" ADD CONSTRAINT "replies_person_id_people_id_fk" FOREIGN KEY ("person_id") REFERENCES "public"."people"("id") ON DELETE restrict ON UPDATE no action;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  ALTER TABLE "runs" ADD CONSTRAINT "runs_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  ALTER TABLE "sender_inboxes" ADD CONSTRAINT "sender_inboxes_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  ALTER TABLE "sends" ADD CONSTRAINT "sends_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  ALTER TABLE "sends" ADD CONSTRAINT "sends_draft_id_drafts_id_fk" FOREIGN KEY ("draft_id") REFERENCES "public"."drafts"("id") ON DELETE restrict ON UPDATE no action;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  ALTER TABLE "sends" ADD CONSTRAINT "sends_run_id_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."runs"("id") ON DELETE restrict ON UPDATE no action;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  ALTER TABLE "sends" ADD CONSTRAINT "sends_sequence_step_id_sequence_steps_id_fk" FOREIGN KEY ("sequence_step_id") REFERENCES "public"."sequence_steps"("id") ON DELETE restrict ON UPDATE no action;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  ALTER TABLE "sends" ADD CONSTRAINT "sends_sender_inbox_id_sender_inboxes_id_fk" FOREIGN KEY ("sender_inbox_id") REFERENCES "public"."sender_inboxes"("id") ON DELETE restrict ON UPDATE no action;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  ALTER TABLE "sequence_steps" ADD CONSTRAINT "sequence_steps_sequence_id_sequences_id_fk" FOREIGN KEY ("sequence_id") REFERENCES "public"."sequences"("id") ON DELETE restrict ON UPDATE no action;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  ALTER TABLE "sequence_steps" ADD CONSTRAINT "sequence_steps_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  ALTER TABLE "sequence_steps" ADD CONSTRAINT "sequence_steps_send_id_sends_id_fk" FOREIGN KEY ("send_id") REFERENCES "public"."sends"("id") ON DELETE restrict ON UPDATE no action;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  ALTER TABLE "sequences" ADD CONSTRAINT "sequences_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  ALTER TABLE "sequences" ADD CONSTRAINT "sequences_draft_id_drafts_id_fk" FOREIGN KEY ("draft_id") REFERENCES "public"."drafts"("id") ON DELETE restrict ON UPDATE no action;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  ALTER TABLE "sequences" ADD CONSTRAINT "sequences_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE restrict ON UPDATE no action;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  ALTER TABLE "sequences" ADD CONSTRAINT "sequences_person_id_people_id_fk" FOREIGN KEY ("person_id") REFERENCES "public"."people"("id") ON DELETE restrict ON UPDATE no action;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  ALTER TABLE "sequences" ADD CONSTRAINT "sequences_sender_inbox_id_sender_inboxes_id_fk" FOREIGN KEY ("sender_inbox_id") REFERENCES "public"."sender_inboxes"("id") ON DELETE restrict ON UPDATE no action;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  ALTER TABLE "sessions" ADD CONSTRAINT "sessions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  ALTER TABLE "sessions" ADD CONSTRAINT "sessions_active_workspace_id_workspaces_id_fk" FOREIGN KEY ("active_workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  ALTER TABLE "signals" ADD CONSTRAINT "signals_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  ALTER TABLE "signals" ADD CONSTRAINT "signals_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE restrict ON UPDATE no action;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  ALTER TABLE "signals" ADD CONSTRAINT "signals_raw_log_id_provider_raw_logs_id_fk" FOREIGN KEY ("raw_log_id") REFERENCES "public"."provider_raw_logs"("id") ON DELETE restrict ON UPDATE no action;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  ALTER TABLE "suppression" ADD CONSTRAINT "suppression_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  ALTER TABLE "voice_examples" ADD CONSTRAINT "voice_examples_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  ALTER TABLE "voice_examples" ADD CONSTRAINT "voice_examples_source_draft_id_drafts_id_fk" FOREIGN KEY ("source_draft_id") REFERENCES "public"."drafts"("id") ON DELETE restrict ON UPDATE no action;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  ALTER TABLE "webhook_deliveries" ADD CONSTRAINT "webhook_deliveries_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  ALTER TABLE "weekly_metrics" ADD CONSTRAINT "weekly_metrics_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  ALTER TABLE "workspace_members" ADD CONSTRAINT "workspace_members_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  ALTER TABLE "workspace_members" ADD CONSTRAINT "workspace_members_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  ALTER TABLE "workspace_plans" ADD CONSTRAINT "workspace_plans_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  ALTER TABLE "workspace_secrets" ADD CONSTRAINT "workspace_secrets_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  ALTER TABLE "workspace_send_settings" ADD CONSTRAINT "workspace_send_settings_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  ALTER TABLE "workspace_state" ADD CONSTRAINT "workspace_state_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  ALTER TABLE "workspace_voice_settings" ADD CONSTRAINT "workspace_voice_settings_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS "accounts_workspace_domain_unique" ON "accounts" USING btree ("workspace_id","domain");

CREATE INDEX IF NOT EXISTS "accounts_workspace_idx" ON "accounts" USING btree ("workspace_id");

CREATE INDEX IF NOT EXISTS "accounts_raw_log_idx" ON "accounts" USING btree ("raw_log_id");

CREATE INDEX IF NOT EXISTS "accounts_qualification_idx" ON "accounts" USING btree ("workspace_id","qualification_status","qualification_score");

CREATE INDEX IF NOT EXISTS "api_usage_logs_workspace_idx" ON "api_usage_logs" USING btree ("workspace_id","created_at");

CREATE INDEX IF NOT EXISTS "api_usage_logs_run_idx" ON "api_usage_logs" USING btree ("run_id");

CREATE UNIQUE INDEX IF NOT EXISTS "approvals_draft_unique" ON "approvals" USING btree ("draft_id");

CREATE INDEX IF NOT EXISTS "approvals_workspace_idx" ON "approvals" USING btree ("workspace_id");

CREATE UNIQUE INDEX IF NOT EXISTS "brain_document_revisions_unique" ON "brain_document_revisions" USING btree ("workspace_id","filename","version");

CREATE INDEX IF NOT EXISTS "brain_document_revisions_workspace_idx" ON "brain_document_revisions" USING btree ("workspace_id","filename","created_at");

CREATE UNIQUE INDEX IF NOT EXISTS "brain_documents_workspace_filename_unique" ON "brain_documents" USING btree ("workspace_id","filename");

CREATE INDEX IF NOT EXISTS "brain_documents_workspace_idx" ON "brain_documents" USING btree ("workspace_id");

CREATE UNIQUE INDEX IF NOT EXISTS "crm_sync_links_unique" ON "crm_sync_links" USING btree ("workspace_id","provider","entity_type","local_id");

CREATE INDEX IF NOT EXISTS "crm_sync_links_workspace_idx" ON "crm_sync_links" USING btree ("workspace_id","provider","entity_type");

CREATE INDEX IF NOT EXISTS "domain_health_checks_workspace_domain_idx" ON "domain_health_checks" USING btree ("workspace_id","domain","checked_at");

CREATE UNIQUE INDEX IF NOT EXISTS "drafts_active_opportunity_unique" ON "drafts" USING btree ("opportunity_id") WHERE "drafts"."status" <> 'dropped';

CREATE INDEX IF NOT EXISTS "drafts_status_idx" ON "drafts" USING btree ("status");

CREATE INDEX IF NOT EXISTS "drafts_run_idx" ON "drafts" USING btree ("run_id");

CREATE INDEX IF NOT EXISTS "drafts_account_idx" ON "drafts" USING btree ("account_id");

CREATE INDEX IF NOT EXISTS "drafts_workspace_idx" ON "drafts" USING btree ("workspace_id");

CREATE INDEX IF NOT EXISTS "drafts_opportunity_idx" ON "drafts" USING btree ("opportunity_id");

CREATE INDEX IF NOT EXISTS "drafts_person_idx" ON "drafts" USING btree ("person_id");

CREATE INDEX IF NOT EXISTS "drafts_signal_idx" ON "drafts" USING btree ("signal_id");

CREATE INDEX IF NOT EXISTS "drafts_pending_review_idx" ON "drafts" USING btree ("workspace_id","created_at") WHERE "drafts"."status" = 'pending_review';

CREATE INDEX IF NOT EXISTS "enrichment_attempts_person_idx" ON "enrichment_attempts" USING btree ("person_id");

CREATE INDEX IF NOT EXISTS "enrichment_attempts_account_idx" ON "enrichment_attempts" USING btree ("account_id");

CREATE INDEX IF NOT EXISTS "enrichment_attempts_run_idx" ON "enrichment_attempts" USING btree ("run_id");

CREATE INDEX IF NOT EXISTS "enrichment_attempts_workspace_idx" ON "enrichment_attempts" USING btree ("workspace_id");

CREATE UNIQUE INDEX IF NOT EXISTS "enrichment_cache_key_unique" ON "enrichment_cache" USING btree ("workspace_id","cache_kind","normalized_key");

CREATE INDEX IF NOT EXISTS "enrichment_cache_expires_idx" ON "enrichment_cache" USING btree ("workspace_id","expires_at");

CREATE INDEX IF NOT EXISTS "events_outcome_idx" ON "events" USING btree ("outcome");

CREATE INDEX IF NOT EXISTS "events_run_idx" ON "events" USING btree ("run_id");

CREATE INDEX IF NOT EXISTS "events_entity_idx" ON "events" USING btree ("entity_type","entity_id");

CREATE INDEX IF NOT EXISTS "events_workspace_idx" ON "events" USING btree ("workspace_id");

CREATE INDEX IF NOT EXISTS "events_workspace_created_idx" ON "events" USING btree ("workspace_id","timestamp");

CREATE INDEX IF NOT EXISTS "inbound_leads_email_idx" ON "inbound_leads" USING btree ("email","received_at");

CREATE INDEX IF NOT EXISTS "inbound_leads_workspace_idx" ON "inbound_leads" USING btree ("workspace_id");

CREATE INDEX IF NOT EXISTS "inbound_leads_account_idx" ON "inbound_leads" USING btree ("account_id");

CREATE UNIQUE INDEX IF NOT EXISTS "outreach_opportunities_dedupe_unique" ON "outreach_opportunities" USING btree ("person_id","signal_id","source_url");

CREATE INDEX IF NOT EXISTS "outreach_opportunities_workspace_idx" ON "outreach_opportunities" USING btree ("workspace_id");

CREATE INDEX IF NOT EXISTS "outreach_opportunities_person_idx" ON "outreach_opportunities" USING btree ("person_id");

CREATE INDEX IF NOT EXISTS "outreach_opportunities_signal_idx" ON "outreach_opportunities" USING btree ("signal_id");

CREATE UNIQUE INDEX IF NOT EXISTS "people_workspace_person_key_unique" ON "people" USING btree ("workspace_id","person_key");

CREATE UNIQUE INDEX IF NOT EXISTS "people_account_profile_unique" ON "people" USING btree ("account_id","profile_url");

CREATE UNIQUE INDEX IF NOT EXISTS "people_account_name_unique" ON "people" USING btree ("account_id",lower(trim("name")));

CREATE UNIQUE INDEX IF NOT EXISTS "people_workspace_email_unique" ON "people" USING btree ("workspace_id","email");

CREATE UNIQUE INDEX IF NOT EXISTS "people_workspace_profile_url_unique" ON "people" USING btree ("workspace_id","profile_url");

CREATE INDEX IF NOT EXISTS "people_account_idx" ON "people" USING btree ("account_id");

CREATE INDEX IF NOT EXISTS "people_workspace_idx" ON "people" USING btree ("workspace_id");

CREATE INDEX IF NOT EXISTS "provider_raw_logs_run_idx" ON "provider_raw_logs" USING btree ("run_id");

CREATE INDEX IF NOT EXISTS "provider_raw_logs_query_idx" ON "provider_raw_logs" USING btree ("query_or_domain");

CREATE INDEX IF NOT EXISTS "provider_raw_logs_workspace_idx" ON "provider_raw_logs" USING btree ("workspace_id");

CREATE INDEX IF NOT EXISTS "replies_send_idx" ON "replies" USING btree ("send_id");

CREATE INDEX IF NOT EXISTS "replies_workspace_idx" ON "replies" USING btree ("workspace_id");

CREATE INDEX IF NOT EXISTS "replies_account_idx" ON "replies" USING btree ("account_id");

CREATE INDEX IF NOT EXISTS "replies_person_idx" ON "replies" USING btree ("person_id");

CREATE UNIQUE INDEX IF NOT EXISTS "replies_terminal_unique" ON "replies" USING btree ("send_id","outcome") WHERE "replies"."outcome" IN ('opt_out', 'hard_bounce');

CREATE INDEX IF NOT EXISTS "runs_workspace_idx" ON "runs" USING btree ("workspace_id");

CREATE UNIQUE INDEX IF NOT EXISTS "sender_inboxes_workspace_email_unique" ON "sender_inboxes" USING btree ("workspace_id","email");

CREATE INDEX IF NOT EXISTS "sender_inboxes_workspace_status_idx" ON "sender_inboxes" USING btree ("workspace_id","status");

CREATE UNIQUE INDEX IF NOT EXISTS "sends_draft_legacy_unique" ON "sends" USING btree ("draft_id") WHERE "sends"."sequence_step_id" IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS "sends_sequence_step_unique" ON "sends" USING btree ("sequence_step_id") WHERE "sends"."sequence_step_id" IS NOT NULL;

CREATE INDEX IF NOT EXISTS "sends_sent_at_idx" ON "sends" USING btree ("sent_at");

CREATE INDEX IF NOT EXISTS "sends_workspace_idx" ON "sends" USING btree ("workspace_id");

CREATE INDEX IF NOT EXISTS "sends_draft_idx" ON "sends" USING btree ("draft_id");

CREATE INDEX IF NOT EXISTS "sends_run_idx" ON "sends" USING btree ("run_id");

CREATE INDEX IF NOT EXISTS "sends_sender_inbox_idx" ON "sends" USING btree ("sender_inbox_id");

CREATE UNIQUE INDEX IF NOT EXISTS "sequence_steps_sequence_number_unique" ON "sequence_steps" USING btree ("sequence_id","step_number");

CREATE INDEX IF NOT EXISTS "sequence_steps_due_idx" ON "sequence_steps" USING btree ("workspace_id","status","scheduled_for");

CREATE INDEX IF NOT EXISTS "sequence_steps_scheduled_idx" ON "sequence_steps" USING btree ("workspace_id","scheduled_for") WHERE "sequence_steps"."status" = 'scheduled';

CREATE INDEX IF NOT EXISTS "sequence_steps_send_idx" ON "sequence_steps" USING btree ("send_id");

CREATE UNIQUE INDEX IF NOT EXISTS "sequences_draft_unique" ON "sequences" USING btree ("draft_id");

CREATE INDEX IF NOT EXISTS "sequences_workspace_status_idx" ON "sequences" USING btree ("workspace_id","status");

CREATE INDEX IF NOT EXISTS "sequences_person_idx" ON "sequences" USING btree ("workspace_id","person_id");

CREATE INDEX IF NOT EXISTS "sequences_account_idx" ON "sequences" USING btree ("account_id");

CREATE INDEX IF NOT EXISTS "sequences_sender_inbox_idx" ON "sequences" USING btree ("sender_inbox_id");

CREATE UNIQUE INDEX IF NOT EXISTS "sessions_token_hash_unique" ON "sessions" USING btree ("token_hash");

CREATE INDEX IF NOT EXISTS "sessions_user_idx" ON "sessions" USING btree ("user_id");

CREATE INDEX IF NOT EXISTS "sessions_active_workspace_idx" ON "sessions" USING btree ("active_workspace_id");

CREATE UNIQUE INDEX IF NOT EXISTS "signals_workspace_signal_key_unique" ON "signals" USING btree ("workspace_id","signal_key");

CREATE UNIQUE INDEX IF NOT EXISTS "signals_dedupe_unique" ON "signals" USING btree ("account_id","source_url","signal_type");

CREATE INDEX IF NOT EXISTS "signals_workspace_idx" ON "signals" USING btree ("workspace_id");

CREATE INDEX IF NOT EXISTS "signals_account_idx" ON "signals" USING btree ("account_id");

CREATE INDEX IF NOT EXISTS "signals_raw_log_idx" ON "signals" USING btree ("raw_log_id");

CREATE UNIQUE INDEX IF NOT EXISTS "suppression_workspace_type_value_unique" ON "suppression" USING btree ("workspace_id","type","value");

CREATE INDEX IF NOT EXISTS "suppression_workspace_idx" ON "suppression" USING btree ("workspace_id");

CREATE UNIQUE INDEX IF NOT EXISTS "users_email_unique" ON "users" USING btree ("email");

CREATE INDEX IF NOT EXISTS "voice_examples_workspace_kind_idx" ON "voice_examples" USING btree ("workspace_id","kind","created_at");

CREATE UNIQUE INDEX IF NOT EXISTS "voice_examples_source_draft_unique" ON "voice_examples" USING btree ("workspace_id","kind","source_draft_id") WHERE "voice_examples"."source_draft_id" IS NOT NULL;

CREATE INDEX IF NOT EXISTS "voice_examples_source_draft_idx" ON "voice_examples" USING btree ("source_draft_id");

CREATE UNIQUE INDEX IF NOT EXISTS "webhook_deliveries_key_unique" ON "webhook_deliveries" USING btree ("delivery_key");

CREATE INDEX IF NOT EXISTS "webhook_deliveries_workspace_idx" ON "webhook_deliveries" USING btree ("workspace_id");

CREATE UNIQUE INDEX IF NOT EXISTS "weekly_metrics_workspace_week_unique" ON "weekly_metrics" USING btree ("workspace_id","week_start");

CREATE UNIQUE INDEX IF NOT EXISTS "workspace_members_unique" ON "workspace_members" USING btree ("workspace_id","user_id");

CREATE INDEX IF NOT EXISTS "workspace_members_user_idx" ON "workspace_members" USING btree ("user_id");

CREATE INDEX IF NOT EXISTS "workspace_members_workspace_idx" ON "workspace_members" USING btree ("workspace_id");

CREATE UNIQUE INDEX IF NOT EXISTS "workspace_secrets_key_unique" ON "workspace_secrets" USING btree ("workspace_id","key_name");

CREATE INDEX IF NOT EXISTS "workspace_secrets_workspace_idx" ON "workspace_secrets" USING btree ("workspace_id");

CREATE INDEX IF NOT EXISTS "workspace_state_workspace_idx" ON "workspace_state" USING btree ("workspace_id");

CREATE UNIQUE INDEX IF NOT EXISTS "workspaces_slug_unique" ON "workspaces" USING btree ("slug");
