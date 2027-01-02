-- GTM Agent RLS, workspace isolation, and updated_at triggers.
-- Apply after supabase/schema.sql. service_role and the postgres owner with BYPASSRLS still bypass these policies.

CREATE OR REPLACE FUNCTION set_updated_at()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS workspaces_set_updated_at ON workspaces;
CREATE TRIGGER workspaces_set_updated_at
BEFORE UPDATE ON workspaces
FOR EACH ROW
EXECUTE FUNCTION set_updated_at();

DROP TRIGGER IF EXISTS accounts_set_updated_at ON accounts;
CREATE TRIGGER accounts_set_updated_at
BEFORE UPDATE ON accounts
FOR EACH ROW
EXECUTE FUNCTION set_updated_at();

DROP TRIGGER IF EXISTS sequences_set_updated_at ON sequences;
CREATE TRIGGER sequences_set_updated_at
BEFORE UPDATE ON sequences
FOR EACH ROW
EXECUTE FUNCTION set_updated_at();

DROP TRIGGER IF EXISTS sender_inboxes_set_updated_at ON sender_inboxes;
CREATE TRIGGER sender_inboxes_set_updated_at
BEFORE UPDATE ON sender_inboxes
FOR EACH ROW
EXECUTE FUNCTION set_updated_at();

DROP TRIGGER IF EXISTS brain_documents_set_updated_at ON brain_documents;
CREATE TRIGGER brain_documents_set_updated_at
BEFORE UPDATE ON brain_documents
FOR EACH ROW
EXECUTE FUNCTION set_updated_at();

DROP TRIGGER IF EXISTS workspace_plans_set_updated_at ON workspace_plans;
CREATE TRIGGER workspace_plans_set_updated_at
BEFORE UPDATE ON workspace_plans
FOR EACH ROW
EXECUTE FUNCTION set_updated_at();

DROP TRIGGER IF EXISTS workspace_secrets_set_updated_at ON workspace_secrets;
CREATE TRIGGER workspace_secrets_set_updated_at
BEFORE UPDATE ON workspace_secrets
FOR EACH ROW
EXECUTE FUNCTION set_updated_at();

DROP TRIGGER IF EXISTS workspace_voice_settings_set_updated_at ON workspace_voice_settings;
CREATE TRIGGER workspace_voice_settings_set_updated_at
BEFORE UPDATE ON workspace_voice_settings
FOR EACH ROW
EXECUTE FUNCTION set_updated_at();

DROP TRIGGER IF EXISTS workspace_send_settings_set_updated_at ON workspace_send_settings;
CREATE TRIGGER workspace_send_settings_set_updated_at
BEFORE UPDATE ON workspace_send_settings
FOR EACH ROW
EXECUTE FUNCTION set_updated_at();

CREATE OR REPLACE FUNCTION brain_document_revisions_append_only()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'brain_document_revisions are append-only';
END;
$$;

DROP TRIGGER IF EXISTS brain_document_revisions_no_update ON brain_document_revisions;
CREATE TRIGGER brain_document_revisions_no_update
BEFORE UPDATE OR DELETE ON brain_document_revisions
FOR EACH ROW
EXECUTE FUNCTION brain_document_revisions_append_only();

CREATE OR REPLACE FUNCTION events_append_only()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'events are append-only';
END;
$$;

DROP TRIGGER IF EXISTS events_no_update ON events;
CREATE TRIGGER events_no_update
BEFORE UPDATE OR DELETE ON events
FOR EACH ROW
EXECUTE FUNCTION events_append_only();

ALTER TABLE workspaces ENABLE ROW LEVEL SECURITY;
ALTER TABLE workspaces FORCE ROW LEVEL SECURITY;
ALTER TABLE workspace_state ENABLE ROW LEVEL SECURITY;
ALTER TABLE workspace_state FORCE ROW LEVEL SECURITY;
ALTER TABLE brain_documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE brain_documents FORCE ROW LEVEL SECURITY;
ALTER TABLE brain_document_revisions ENABLE ROW LEVEL SECURITY;
ALTER TABLE brain_document_revisions FORCE ROW LEVEL SECURITY;
ALTER TABLE workspace_plans ENABLE ROW LEVEL SECURITY;
ALTER TABLE workspace_plans FORCE ROW LEVEL SECURITY;
ALTER TABLE workspace_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE workspace_members FORCE ROW LEVEL SECURITY;
ALTER TABLE accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE accounts FORCE ROW LEVEL SECURITY;
ALTER TABLE people ENABLE ROW LEVEL SECURITY;
ALTER TABLE people FORCE ROW LEVEL SECURITY;
ALTER TABLE signals ENABLE ROW LEVEL SECURITY;
ALTER TABLE signals FORCE ROW LEVEL SECURITY;
ALTER TABLE outreach_opportunities ENABLE ROW LEVEL SECURITY;
ALTER TABLE outreach_opportunities FORCE ROW LEVEL SECURITY;
ALTER TABLE suppression ENABLE ROW LEVEL SECURITY;
ALTER TABLE suppression FORCE ROW LEVEL SECURITY;
ALTER TABLE runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE runs FORCE ROW LEVEL SECURITY;
ALTER TABLE provider_raw_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE provider_raw_logs FORCE ROW LEVEL SECURITY;
ALTER TABLE enrichment_attempts ENABLE ROW LEVEL SECURITY;
ALTER TABLE enrichment_attempts FORCE ROW LEVEL SECURITY;
ALTER TABLE drafts ENABLE ROW LEVEL SECURITY;
ALTER TABLE drafts FORCE ROW LEVEL SECURITY;
ALTER TABLE approvals ENABLE ROW LEVEL SECURITY;
ALTER TABLE approvals FORCE ROW LEVEL SECURITY;
ALTER TABLE sender_inboxes ENABLE ROW LEVEL SECURITY;
ALTER TABLE sender_inboxes FORCE ROW LEVEL SECURITY;
ALTER TABLE sequences ENABLE ROW LEVEL SECURITY;
ALTER TABLE sequences FORCE ROW LEVEL SECURITY;
ALTER TABLE sequence_steps ENABLE ROW LEVEL SECURITY;
ALTER TABLE sequence_steps FORCE ROW LEVEL SECURITY;
ALTER TABLE sends ENABLE ROW LEVEL SECURITY;
ALTER TABLE sends FORCE ROW LEVEL SECURITY;
ALTER TABLE replies ENABLE ROW LEVEL SECURITY;
ALTER TABLE replies FORCE ROW LEVEL SECURITY;
ALTER TABLE inbound_leads ENABLE ROW LEVEL SECURITY;
ALTER TABLE inbound_leads FORCE ROW LEVEL SECURITY;
ALTER TABLE webhook_deliveries ENABLE ROW LEVEL SECURITY;
ALTER TABLE webhook_deliveries FORCE ROW LEVEL SECURITY;
ALTER TABLE weekly_metrics ENABLE ROW LEVEL SECURITY;
ALTER TABLE weekly_metrics FORCE ROW LEVEL SECURITY;
ALTER TABLE enrichment_cache ENABLE ROW LEVEL SECURITY;
ALTER TABLE enrichment_cache FORCE ROW LEVEL SECURITY;
ALTER TABLE workspace_secrets ENABLE ROW LEVEL SECURITY;
ALTER TABLE workspace_secrets FORCE ROW LEVEL SECURITY;
ALTER TABLE api_usage_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE api_usage_logs FORCE ROW LEVEL SECURITY;
ALTER TABLE workspace_voice_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE workspace_voice_settings FORCE ROW LEVEL SECURITY;
ALTER TABLE voice_examples ENABLE ROW LEVEL SECURITY;
ALTER TABLE voice_examples FORCE ROW LEVEL SECURITY;
ALTER TABLE workspace_send_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE workspace_send_settings FORCE ROW LEVEL SECURITY;
ALTER TABLE domain_health_checks ENABLE ROW LEVEL SECURITY;
ALTER TABLE domain_health_checks FORCE ROW LEVEL SECURITY;
ALTER TABLE crm_sync_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE crm_sync_links FORCE ROW LEVEL SECURITY;
ALTER TABLE events ENABLE ROW LEVEL SECURITY;
ALTER TABLE events FORCE ROW LEVEL SECURITY;
ALTER TABLE users ENABLE ROW LEVEL SECURITY;
ALTER TABLE users FORCE ROW LEVEL SECURITY;
ALTER TABLE sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE sessions FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS workspaces_isolation ON workspaces;
CREATE POLICY workspaces_isolation ON workspaces
  FOR ALL
  USING (id = current_setting('app.workspace_id', true))
  WITH CHECK (id = current_setting('app.workspace_id', true));

DROP POLICY IF EXISTS workspace_state_isolation ON workspace_state;
CREATE POLICY workspace_state_isolation ON workspace_state
  FOR ALL
  USING (workspace_id = current_setting('app.workspace_id', true))
  WITH CHECK (workspace_id = current_setting('app.workspace_id', true));

DROP POLICY IF EXISTS brain_documents_isolation ON brain_documents;
CREATE POLICY brain_documents_isolation ON brain_documents
  FOR ALL
  USING (workspace_id = current_setting('app.workspace_id', true))
  WITH CHECK (workspace_id = current_setting('app.workspace_id', true));

DROP POLICY IF EXISTS brain_document_revisions_isolation ON brain_document_revisions;
CREATE POLICY brain_document_revisions_isolation ON brain_document_revisions
  FOR ALL
  USING (workspace_id = current_setting('app.workspace_id', true))
  WITH CHECK (workspace_id = current_setting('app.workspace_id', true));

DROP POLICY IF EXISTS workspace_plans_isolation ON workspace_plans;
CREATE POLICY workspace_plans_isolation ON workspace_plans
  FOR ALL
  USING (workspace_id = current_setting('app.workspace_id', true))
  WITH CHECK (workspace_id = current_setting('app.workspace_id', true));

DROP POLICY IF EXISTS workspace_members_isolation ON workspace_members;
CREATE POLICY workspace_members_isolation ON workspace_members
  FOR ALL
  USING (workspace_id = current_setting('app.workspace_id', true))
  WITH CHECK (workspace_id = current_setting('app.workspace_id', true));

DROP POLICY IF EXISTS accounts_isolation ON accounts;
CREATE POLICY accounts_isolation ON accounts
  FOR ALL
  USING (workspace_id = current_setting('app.workspace_id', true))
  WITH CHECK (workspace_id = current_setting('app.workspace_id', true));

DROP POLICY IF EXISTS people_isolation ON people;
CREATE POLICY people_isolation ON people
  FOR ALL
  USING (workspace_id = current_setting('app.workspace_id', true))
  WITH CHECK (workspace_id = current_setting('app.workspace_id', true));

DROP POLICY IF EXISTS signals_isolation ON signals;
CREATE POLICY signals_isolation ON signals
  FOR ALL
  USING (workspace_id = current_setting('app.workspace_id', true))
  WITH CHECK (workspace_id = current_setting('app.workspace_id', true));

DROP POLICY IF EXISTS outreach_opportunities_isolation ON outreach_opportunities;
CREATE POLICY outreach_opportunities_isolation ON outreach_opportunities
  FOR ALL
  USING (workspace_id = current_setting('app.workspace_id', true))
  WITH CHECK (workspace_id = current_setting('app.workspace_id', true));

DROP POLICY IF EXISTS suppression_isolation ON suppression;
CREATE POLICY suppression_isolation ON suppression
  FOR ALL
  USING (workspace_id = current_setting('app.workspace_id', true))
  WITH CHECK (workspace_id = current_setting('app.workspace_id', true));

DROP POLICY IF EXISTS runs_isolation ON runs;
CREATE POLICY runs_isolation ON runs
  FOR ALL
  USING (workspace_id = current_setting('app.workspace_id', true))
  WITH CHECK (workspace_id = current_setting('app.workspace_id', true));

DROP POLICY IF EXISTS provider_raw_logs_isolation ON provider_raw_logs;
CREATE POLICY provider_raw_logs_isolation ON provider_raw_logs
  FOR ALL
  USING (workspace_id = current_setting('app.workspace_id', true))
  WITH CHECK (workspace_id = current_setting('app.workspace_id', true));

DROP POLICY IF EXISTS enrichment_attempts_isolation ON enrichment_attempts;
CREATE POLICY enrichment_attempts_isolation ON enrichment_attempts
  FOR ALL
  USING (workspace_id = current_setting('app.workspace_id', true))
  WITH CHECK (workspace_id = current_setting('app.workspace_id', true));

DROP POLICY IF EXISTS drafts_isolation ON drafts;
CREATE POLICY drafts_isolation ON drafts
  FOR ALL
  USING (workspace_id = current_setting('app.workspace_id', true))
  WITH CHECK (workspace_id = current_setting('app.workspace_id', true));

DROP POLICY IF EXISTS approvals_isolation ON approvals;
CREATE POLICY approvals_isolation ON approvals
  FOR ALL
  USING (workspace_id = current_setting('app.workspace_id', true))
  WITH CHECK (workspace_id = current_setting('app.workspace_id', true));

DROP POLICY IF EXISTS sender_inboxes_isolation ON sender_inboxes;
CREATE POLICY sender_inboxes_isolation ON sender_inboxes
  FOR ALL
  USING (workspace_id = current_setting('app.workspace_id', true))
  WITH CHECK (workspace_id = current_setting('app.workspace_id', true));

DROP POLICY IF EXISTS sequences_isolation ON sequences;
CREATE POLICY sequences_isolation ON sequences
  FOR ALL
  USING (workspace_id = current_setting('app.workspace_id', true))
  WITH CHECK (workspace_id = current_setting('app.workspace_id', true));

DROP POLICY IF EXISTS sequence_steps_isolation ON sequence_steps;
CREATE POLICY sequence_steps_isolation ON sequence_steps
  FOR ALL
  USING (workspace_id = current_setting('app.workspace_id', true))
  WITH CHECK (workspace_id = current_setting('app.workspace_id', true));

DROP POLICY IF EXISTS sends_isolation ON sends;
CREATE POLICY sends_isolation ON sends
  FOR ALL
  USING (workspace_id = current_setting('app.workspace_id', true))
  WITH CHECK (workspace_id = current_setting('app.workspace_id', true));

DROP POLICY IF EXISTS replies_isolation ON replies;
CREATE POLICY replies_isolation ON replies
  FOR ALL
  USING (workspace_id = current_setting('app.workspace_id', true))
  WITH CHECK (workspace_id = current_setting('app.workspace_id', true));

DROP POLICY IF EXISTS inbound_leads_isolation ON inbound_leads;
CREATE POLICY inbound_leads_isolation ON inbound_leads
  FOR ALL
  USING (workspace_id = current_setting('app.workspace_id', true))
  WITH CHECK (workspace_id = current_setting('app.workspace_id', true));

DROP POLICY IF EXISTS webhook_deliveries_isolation ON webhook_deliveries;
CREATE POLICY webhook_deliveries_isolation ON webhook_deliveries
  FOR ALL
  USING (workspace_id = current_setting('app.workspace_id', true))
  WITH CHECK (workspace_id = current_setting('app.workspace_id', true));

DROP POLICY IF EXISTS weekly_metrics_isolation ON weekly_metrics;
CREATE POLICY weekly_metrics_isolation ON weekly_metrics
  FOR ALL
  USING (workspace_id = current_setting('app.workspace_id', true))
  WITH CHECK (workspace_id = current_setting('app.workspace_id', true));

DROP POLICY IF EXISTS enrichment_cache_isolation ON enrichment_cache;
CREATE POLICY enrichment_cache_isolation ON enrichment_cache
  FOR ALL
  USING (workspace_id = current_setting('app.workspace_id', true))
  WITH CHECK (workspace_id = current_setting('app.workspace_id', true));

DROP POLICY IF EXISTS workspace_secrets_isolation ON workspace_secrets;
CREATE POLICY workspace_secrets_isolation ON workspace_secrets
  FOR ALL
  USING (workspace_id = current_setting('app.workspace_id', true))
  WITH CHECK (workspace_id = current_setting('app.workspace_id', true));

DROP POLICY IF EXISTS api_usage_logs_isolation ON api_usage_logs;
CREATE POLICY api_usage_logs_isolation ON api_usage_logs
  FOR ALL
  USING (workspace_id = current_setting('app.workspace_id', true))
  WITH CHECK (workspace_id = current_setting('app.workspace_id', true));

DROP POLICY IF EXISTS workspace_voice_settings_isolation ON workspace_voice_settings;
CREATE POLICY workspace_voice_settings_isolation ON workspace_voice_settings
  FOR ALL
  USING (workspace_id = current_setting('app.workspace_id', true))
  WITH CHECK (workspace_id = current_setting('app.workspace_id', true));

DROP POLICY IF EXISTS voice_examples_isolation ON voice_examples;
CREATE POLICY voice_examples_isolation ON voice_examples
  FOR ALL
  USING (workspace_id = current_setting('app.workspace_id', true))
  WITH CHECK (workspace_id = current_setting('app.workspace_id', true));

DROP POLICY IF EXISTS workspace_send_settings_isolation ON workspace_send_settings;
CREATE POLICY workspace_send_settings_isolation ON workspace_send_settings
  FOR ALL
  USING (workspace_id = current_setting('app.workspace_id', true))
  WITH CHECK (workspace_id = current_setting('app.workspace_id', true));

DROP POLICY IF EXISTS domain_health_checks_isolation ON domain_health_checks;
CREATE POLICY domain_health_checks_isolation ON domain_health_checks
  FOR ALL
  USING (workspace_id = current_setting('app.workspace_id', true))
  WITH CHECK (workspace_id = current_setting('app.workspace_id', true));

DROP POLICY IF EXISTS crm_sync_links_isolation ON crm_sync_links;
CREATE POLICY crm_sync_links_isolation ON crm_sync_links
  FOR ALL
  USING (workspace_id = current_setting('app.workspace_id', true))
  WITH CHECK (workspace_id = current_setting('app.workspace_id', true));

DROP POLICY IF EXISTS events_isolation ON events;
CREATE POLICY events_isolation ON events
  FOR ALL
  USING (workspace_id = current_setting('app.workspace_id', true))
  WITH CHECK (workspace_id = current_setting('app.workspace_id', true));

-- users and sessions are not workspace-scoped. RLS is enabled with no anon/authenticated policies,
-- so only BYPASSRLS roles (postgres, service_role) can read password hashes and session token hashes.
