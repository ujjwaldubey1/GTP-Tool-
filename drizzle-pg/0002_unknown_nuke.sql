CREATE TABLE "brain_document_revisions" (
	"id" serial PRIMARY KEY NOT NULL,
	"workspace_id" text DEFAULT 'default' NOT NULL,
	"filename" text NOT NULL,
	"version" integer NOT NULL,
	"content" text NOT NULL,
	"diff_summary" text NOT NULL,
	"updated_by" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "brain_document_revisions_filename_valid" CHECK ("brain_document_revisions"."filename" IN ('icp.md', 'signals.md', 'personas.md', 'proof.md', 'voice.md', 'suppression.md')),
	CONSTRAINT "brain_document_revisions_version_valid" CHECK ("brain_document_revisions"."version" >= 1)
);
--> statement-breakpoint
CREATE TABLE "brain_documents" (
	"id" serial PRIMARY KEY NOT NULL,
	"workspace_id" text DEFAULT 'default' NOT NULL,
	"filename" text NOT NULL,
	"content" text NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"updated_by" text NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "brain_documents_filename_valid" CHECK ("brain_documents"."filename" IN ('icp.md', 'signals.md', 'personas.md', 'proof.md', 'voice.md', 'suppression.md')),
	CONSTRAINT "brain_documents_version_valid" CHECK ("brain_documents"."version" >= 1)
);
--> statement-breakpoint
ALTER TABLE "accounts" DROP CONSTRAINT "accounts_checked_at_utc";--> statement-breakpoint
ALTER TABLE "accounts" DROP CONSTRAINT "accounts_created_at_utc";--> statement-breakpoint
ALTER TABLE "accounts" DROP CONSTRAINT "accounts_updated_at_utc";--> statement-breakpoint
ALTER TABLE "approvals" DROP CONSTRAINT "approvals_decided_at_utc";--> statement-breakpoint
ALTER TABLE "drafts" DROP CONSTRAINT "drafts_created_at_utc";--> statement-breakpoint
ALTER TABLE "enrichment_attempts" DROP CONSTRAINT "enrichment_attempts_created_at_utc";--> statement-breakpoint
ALTER TABLE "outreach_opportunities" DROP CONSTRAINT "outreach_opportunities_created_at_utc";--> statement-breakpoint
ALTER TABLE "people" DROP CONSTRAINT "people_checked_at_utc";--> statement-breakpoint
ALTER TABLE "provider_raw_logs" DROP CONSTRAINT "provider_raw_logs_created_at_utc";--> statement-breakpoint
ALTER TABLE "runs" DROP CONSTRAINT "runs_started_at_utc";--> statement-breakpoint
ALTER TABLE "runs" DROP CONSTRAINT "runs_ended_at_utc";--> statement-breakpoint
ALTER TABLE "sequence_steps" DROP CONSTRAINT "sequence_steps_number_valid";--> statement-breakpoint
ALTER TABLE "sessions" DROP CONSTRAINT "sessions_expires_at_utc";--> statement-breakpoint
ALTER TABLE "sessions" DROP CONSTRAINT "sessions_created_at_utc";--> statement-breakpoint
ALTER TABLE "signals" DROP CONSTRAINT "signals_checked_at_utc";--> statement-breakpoint
ALTER TABLE "signals" DROP CONSTRAINT "signals_source_url_valid";--> statement-breakpoint
ALTER TABLE "suppression" DROP CONSTRAINT "suppression_created_at_utc";--> statement-breakpoint
ALTER TABLE "users" DROP CONSTRAINT "users_created_at_utc";--> statement-breakpoint
ALTER TABLE "workspace_members" DROP CONSTRAINT "workspace_members_created_at_utc";--> statement-breakpoint
ALTER TABLE "workspace_plans" DROP CONSTRAINT "workspace_plans_updated_at_utc";--> statement-breakpoint
ALTER TABLE "workspaces" DROP CONSTRAINT "workspaces_created_at_utc";--> statement-breakpoint
ALTER TABLE "workspaces" DROP CONSTRAINT "workspaces_updated_at_utc";--> statement-breakpoint
ALTER TABLE "accounts" ALTER COLUMN "checked_at" SET DATA TYPE timestamp with time zone USING "checked_at"::timestamp with time zone;--> statement-breakpoint
ALTER TABLE "accounts" ALTER COLUMN "created_at" SET DATA TYPE timestamp with time zone USING "created_at"::timestamp with time zone;--> statement-breakpoint
ALTER TABLE "accounts" ALTER COLUMN "updated_at" SET DATA TYPE timestamp with time zone USING "updated_at"::timestamp with time zone;--> statement-breakpoint
ALTER TABLE "accounts" ALTER COLUMN "qualified_at" SET DATA TYPE timestamp with time zone USING "qualified_at"::timestamp with time zone;--> statement-breakpoint
ALTER TABLE "api_usage_logs" ALTER COLUMN "estimated_cost_usd" SET DATA TYPE numeric(12, 6) USING "estimated_cost_usd"::numeric(12, 6);--> statement-breakpoint
ALTER TABLE "api_usage_logs" ALTER COLUMN "estimated_cost_usd" SET DEFAULT '0';--> statement-breakpoint
ALTER TABLE "api_usage_logs" ALTER COLUMN "saved_cost_usd" SET DATA TYPE numeric(12, 6) USING "saved_cost_usd"::numeric(12, 6);--> statement-breakpoint
ALTER TABLE "api_usage_logs" ALTER COLUMN "saved_cost_usd" SET DEFAULT '0';--> statement-breakpoint
ALTER TABLE "api_usage_logs" ALTER COLUMN "created_at" SET DATA TYPE timestamp with time zone USING "created_at"::timestamp with time zone;--> statement-breakpoint
ALTER TABLE "approvals" ALTER COLUMN "decided_at" SET DATA TYPE timestamp with time zone USING "decided_at"::timestamp with time zone;--> statement-breakpoint
ALTER TABLE "crm_sync_links" ALTER COLUMN "last_synced_at" SET DATA TYPE timestamp with time zone USING "last_synced_at"::timestamp with time zone;--> statement-breakpoint
ALTER TABLE "crm_sync_links" ALTER COLUMN "created_at" SET DATA TYPE timestamp with time zone USING "created_at"::timestamp with time zone;--> statement-breakpoint
ALTER TABLE "domain_health_checks" ALTER COLUMN "checked_at" SET DATA TYPE timestamp with time zone USING "checked_at"::timestamp with time zone;--> statement-breakpoint
ALTER TABLE "drafts" ALTER COLUMN "created_at" SET DATA TYPE timestamp with time zone USING "created_at"::timestamp with time zone;--> statement-breakpoint
ALTER TABLE "enrichment_attempts" ALTER COLUMN "created_at" SET DATA TYPE timestamp with time zone USING "created_at"::timestamp with time zone;--> statement-breakpoint
ALTER TABLE "enrichment_cache" ALTER COLUMN "fetched_at" SET DATA TYPE timestamp with time zone USING "fetched_at"::timestamp with time zone;--> statement-breakpoint
ALTER TABLE "enrichment_cache" ALTER COLUMN "expires_at" SET DATA TYPE timestamp with time zone USING "expires_at"::timestamp with time zone;--> statement-breakpoint
ALTER TABLE "events" ALTER COLUMN "timestamp" SET DATA TYPE timestamp with time zone USING "timestamp"::timestamp with time zone;--> statement-breakpoint
ALTER TABLE "inbound_leads" ALTER COLUMN "received_at" SET DATA TYPE timestamp with time zone USING "received_at"::timestamp with time zone;--> statement-breakpoint
ALTER TABLE "inbound_leads" ALTER COLUMN "completed_at" SET DATA TYPE timestamp with time zone USING "completed_at"::timestamp with time zone;--> statement-breakpoint
ALTER TABLE "outreach_opportunities" ALTER COLUMN "created_at" SET DATA TYPE timestamp with time zone USING "created_at"::timestamp with time zone;--> statement-breakpoint
ALTER TABLE "people" ALTER COLUMN "verified_at" SET DATA TYPE timestamp with time zone USING "verified_at"::timestamp with time zone;--> statement-breakpoint
ALTER TABLE "people" ALTER COLUMN "checked_at" SET DATA TYPE timestamp with time zone USING "checked_at"::timestamp with time zone;--> statement-breakpoint
ALTER TABLE "people" ALTER COLUMN "email_found_at" SET DATA TYPE timestamp with time zone USING "email_found_at"::timestamp with time zone;--> statement-breakpoint
ALTER TABLE "people" ALTER COLUMN "dropped_at" SET DATA TYPE timestamp with time zone USING "dropped_at"::timestamp with time zone;--> statement-breakpoint
ALTER TABLE "provider_raw_logs" ALTER COLUMN "created_at" SET DATA TYPE timestamp with time zone USING "created_at"::timestamp with time zone;--> statement-breakpoint
ALTER TABLE "replies" ALTER COLUMN "received_at" SET DATA TYPE timestamp with time zone USING "received_at"::timestamp with time zone;--> statement-breakpoint
ALTER TABLE "replies" ALTER COLUMN "logged_at" SET DATA TYPE timestamp with time zone USING "logged_at"::timestamp with time zone;--> statement-breakpoint
ALTER TABLE "runs" ALTER COLUMN "started_at" SET DATA TYPE timestamp with time zone USING "started_at"::timestamp with time zone;--> statement-breakpoint
ALTER TABLE "runs" ALTER COLUMN "ended_at" SET DATA TYPE timestamp with time zone USING "ended_at"::timestamp with time zone;--> statement-breakpoint
ALTER TABLE "sender_inboxes" ALTER COLUMN "warmup_started_at" SET DATA TYPE timestamp with time zone USING "warmup_started_at"::timestamp with time zone;--> statement-breakpoint
ALTER TABLE "sender_inboxes" ALTER COLUMN "last_sent_at" SET DATA TYPE timestamp with time zone USING "last_sent_at"::timestamp with time zone;--> statement-breakpoint
ALTER TABLE "sender_inboxes" ALTER COLUMN "created_at" SET DATA TYPE timestamp with time zone USING "created_at"::timestamp with time zone;--> statement-breakpoint
ALTER TABLE "sender_inboxes" ALTER COLUMN "updated_at" SET DATA TYPE timestamp with time zone USING "updated_at"::timestamp with time zone;--> statement-breakpoint
ALTER TABLE "sends" ALTER COLUMN "sent_at" SET DATA TYPE timestamp with time zone USING "sent_at"::timestamp with time zone;--> statement-breakpoint
ALTER TABLE "sequence_steps" ALTER COLUMN "scheduled_for" SET DATA TYPE timestamp with time zone USING "scheduled_for"::timestamp with time zone;--> statement-breakpoint
ALTER TABLE "sequence_steps" ALTER COLUMN "sent_at" SET DATA TYPE timestamp with time zone USING "sent_at"::timestamp with time zone;--> statement-breakpoint
ALTER TABLE "sequence_steps" ALTER COLUMN "created_at" SET DATA TYPE timestamp with time zone USING "created_at"::timestamp with time zone;--> statement-breakpoint
ALTER TABLE "sequences" ALTER COLUMN "approved_at" SET DATA TYPE timestamp with time zone USING "approved_at"::timestamp with time zone;--> statement-breakpoint
ALTER TABLE "sequences" ALTER COLUMN "created_at" SET DATA TYPE timestamp with time zone USING "created_at"::timestamp with time zone;--> statement-breakpoint
ALTER TABLE "sequences" ALTER COLUMN "updated_at" SET DATA TYPE timestamp with time zone USING "updated_at"::timestamp with time zone;--> statement-breakpoint
ALTER TABLE "sessions" ALTER COLUMN "expires_at" SET DATA TYPE timestamp with time zone USING "expires_at"::timestamp with time zone;--> statement-breakpoint
ALTER TABLE "sessions" ALTER COLUMN "created_at" SET DATA TYPE timestamp with time zone USING "created_at"::timestamp with time zone;--> statement-breakpoint
ALTER TABLE "signals" ALTER COLUMN "checked_at" SET DATA TYPE timestamp with time zone USING "checked_at"::timestamp with time zone;--> statement-breakpoint
ALTER TABLE "suppression" ALTER COLUMN "created_at" SET DATA TYPE timestamp with time zone USING "created_at"::timestamp with time zone;--> statement-breakpoint
ALTER TABLE "users" ALTER COLUMN "created_at" SET DATA TYPE timestamp with time zone USING "created_at"::timestamp with time zone;--> statement-breakpoint
ALTER TABLE "voice_examples" ALTER COLUMN "created_at" SET DATA TYPE timestamp with time zone USING "created_at"::timestamp with time zone;--> statement-breakpoint
ALTER TABLE "webhook_deliveries" ALTER COLUMN "received_at" SET DATA TYPE timestamp with time zone USING "received_at"::timestamp with time zone;--> statement-breakpoint
ALTER TABLE "weekly_metrics" ALTER COLUMN "bounce_rate" SET DATA TYPE numeric(6, 4) USING "bounce_rate"::numeric(6, 4);--> statement-breakpoint
ALTER TABLE "weekly_metrics" ALTER COLUMN "computed_at" SET DATA TYPE timestamp with time zone USING "computed_at"::timestamp with time zone;--> statement-breakpoint
ALTER TABLE "workspace_members" ALTER COLUMN "created_at" SET DATA TYPE timestamp with time zone USING "created_at"::timestamp with time zone;--> statement-breakpoint
ALTER TABLE "workspace_plans" ALTER COLUMN "updated_at" SET DATA TYPE timestamp with time zone USING "updated_at"::timestamp with time zone;--> statement-breakpoint
ALTER TABLE "workspace_secrets" ALTER COLUMN "updated_at" SET DATA TYPE timestamp with time zone USING "updated_at"::timestamp with time zone;--> statement-breakpoint
ALTER TABLE "workspace_send_settings" ALTER COLUMN "updated_at" SET DATA TYPE timestamp with time zone USING "updated_at"::timestamp with time zone;--> statement-breakpoint
ALTER TABLE "workspace_voice_settings" ALTER COLUMN "updated_at" SET DATA TYPE timestamp with time zone USING "updated_at"::timestamp with time zone;--> statement-breakpoint
ALTER TABLE "workspaces" ALTER COLUMN "created_at" SET DATA TYPE timestamp with time zone USING "created_at"::timestamp with time zone;--> statement-breakpoint
ALTER TABLE "workspaces" ALTER COLUMN "updated_at" SET DATA TYPE timestamp with time zone USING "updated_at"::timestamp with time zone;--> statement-breakpoint
ALTER TABLE "brain_document_revisions" ADD CONSTRAINT "brain_document_revisions_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "brain_documents" ADD CONSTRAINT "brain_documents_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "brain_document_revisions_unique" ON "brain_document_revisions" USING btree ("workspace_id","filename","version");--> statement-breakpoint
CREATE INDEX "brain_document_revisions_workspace_idx" ON "brain_document_revisions" USING btree ("workspace_id","filename","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "brain_documents_workspace_filename_unique" ON "brain_documents" USING btree ("workspace_id","filename");--> statement-breakpoint
CREATE INDEX "brain_documents_workspace_idx" ON "brain_documents" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "accounts_raw_log_idx" ON "accounts" USING btree ("raw_log_id");--> statement-breakpoint
CREATE INDEX "accounts_qualification_idx" ON "accounts" USING btree ("workspace_id","qualification_status","qualification_score");--> statement-breakpoint
CREATE INDEX "api_usage_logs_run_idx" ON "api_usage_logs" USING btree ("run_id");--> statement-breakpoint
CREATE INDEX "approvals_workspace_idx" ON "approvals" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "drafts_opportunity_idx" ON "drafts" USING btree ("opportunity_id");--> statement-breakpoint
CREATE INDEX "drafts_person_idx" ON "drafts" USING btree ("person_id");--> statement-breakpoint
CREATE INDEX "drafts_signal_idx" ON "drafts" USING btree ("signal_id");--> statement-breakpoint
CREATE INDEX "drafts_pending_review_idx" ON "drafts" USING btree ("workspace_id","created_at") WHERE "drafts"."status" = 'pending_review';--> statement-breakpoint
CREATE INDEX "enrichment_attempts_workspace_idx" ON "enrichment_attempts" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "enrichment_cache_expires_idx" ON "enrichment_cache" USING btree ("workspace_id","expires_at");--> statement-breakpoint
CREATE INDEX "events_workspace_created_idx" ON "events" USING btree ("workspace_id","timestamp");--> statement-breakpoint
CREATE INDEX "inbound_leads_account_idx" ON "inbound_leads" USING btree ("account_id");--> statement-breakpoint
CREATE INDEX "outreach_opportunities_person_idx" ON "outreach_opportunities" USING btree ("person_id");--> statement-breakpoint
CREATE INDEX "outreach_opportunities_signal_idx" ON "outreach_opportunities" USING btree ("signal_id");--> statement-breakpoint
CREATE INDEX "provider_raw_logs_workspace_idx" ON "provider_raw_logs" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "replies_workspace_idx" ON "replies" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "replies_account_idx" ON "replies" USING btree ("account_id");--> statement-breakpoint
CREATE INDEX "replies_person_idx" ON "replies" USING btree ("person_id");--> statement-breakpoint
CREATE INDEX "sends_workspace_idx" ON "sends" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "sends_draft_idx" ON "sends" USING btree ("draft_id");--> statement-breakpoint
CREATE INDEX "sends_run_idx" ON "sends" USING btree ("run_id");--> statement-breakpoint
CREATE INDEX "sends_sender_inbox_idx" ON "sends" USING btree ("sender_inbox_id");--> statement-breakpoint
CREATE INDEX "sequence_steps_scheduled_idx" ON "sequence_steps" USING btree ("workspace_id","scheduled_for") WHERE "sequence_steps"."status" = 'scheduled';--> statement-breakpoint
CREATE INDEX "sequence_steps_send_idx" ON "sequence_steps" USING btree ("send_id");--> statement-breakpoint
CREATE INDEX "sequences_account_idx" ON "sequences" USING btree ("account_id");--> statement-breakpoint
CREATE INDEX "sequences_sender_inbox_idx" ON "sequences" USING btree ("sender_inbox_id");--> statement-breakpoint
CREATE INDEX "sessions_active_workspace_idx" ON "sessions" USING btree ("active_workspace_id");--> statement-breakpoint
CREATE INDEX "signals_account_idx" ON "signals" USING btree ("account_id");--> statement-breakpoint
CREATE INDEX "signals_raw_log_idx" ON "signals" USING btree ("raw_log_id");--> statement-breakpoint
CREATE INDEX "voice_examples_source_draft_idx" ON "voice_examples" USING btree ("source_draft_id");--> statement-breakpoint
CREATE INDEX "webhook_deliveries_workspace_idx" ON "webhook_deliveries" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "workspace_members_workspace_idx" ON "workspace_members" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "workspace_secrets_workspace_idx" ON "workspace_secrets" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "workspace_state_workspace_idx" ON "workspace_state" USING btree ("workspace_id");--> statement-breakpoint
ALTER TABLE "sequence_steps" ADD CONSTRAINT "sequence_steps_number_valid" CHECK ("sequence_steps"."step_number" BETWEEN 1 AND 3);--> statement-breakpoint
ALTER TABLE "signals" ADD CONSTRAINT "signals_source_url_valid" CHECK ("signals"."source_url" ~ '^https?://');--> statement-breakpoint
ALTER TABLE "workspace_send_settings" ADD CONSTRAINT "workspace_send_settings_daily_cap" CHECK ("workspace_send_settings"."max_sends_per_day" <= 100);--> statement-breakpoint
ALTER TABLE "workspace_voice_settings" ADD CONSTRAINT "workspace_voice_settings_max_words" CHECK ("workspace_voice_settings"."max_words" <= 75);--> statement-breakpoint
ALTER TABLE "workspace_voice_settings" ADD CONSTRAINT "workspace_voice_settings_max_sentences" CHECK ("workspace_voice_settings"."max_sentences" <= 4);