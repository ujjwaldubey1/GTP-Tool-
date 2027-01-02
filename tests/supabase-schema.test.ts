import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { parseBrainFile } from "../src/lib/brain/schemas";
import { loadBrain } from "../src/lib/brain/loader";
import * as sqliteSchema from "../src/lib/db/schema";
import * as pgSchema from "../src/lib/db/schema.pg";
import { exportedTableNames } from "../src/lib/db/schema-tables";
import { ctx, memoryStore } from "./helpers";

const TENANT_TABLES = [
  "workspaces",
  "workspace_state",
  "brain_documents",
  "brain_document_revisions",
  "workspace_plans",
  "workspace_members",
  "accounts",
  "people",
  "signals",
  "outreach_opportunities",
  "suppression",
  "runs",
  "provider_raw_logs",
  "enrichment_attempts",
  "drafts",
  "approvals",
  "sender_inboxes",
  "sequences",
  "sequence_steps",
  "sends",
  "replies",
  "inbound_leads",
  "webhook_deliveries",
  "weekly_metrics",
  "enrichment_cache",
  "workspace_secrets",
  "api_usage_logs",
  "workspace_voice_settings",
  "voice_examples",
  "workspace_send_settings",
  "domain_health_checks",
  "crm_sync_links",
  "events",
];

describe("supabase schema parity and artifacts", () => {
  it("keeps 100% table parity including brain documents", () => {
    const sqliteTables = exportedTableNames(sqliteSchema as unknown as Record<string, unknown>);
    const pgTables = exportedTableNames(pgSchema as unknown as Record<string, unknown>);
    expect(pgTables).toEqual(sqliteTables);
    expect(sqliteTables).toContain("brain_documents");
    expect(sqliteTables).toContain("brain_document_revisions");
    expect(sqliteTables).toHaveLength(35);
  });

  it("covers tenant tables with RLS, timestamptz, jsonb and foreign-key indexes", () => {
    const schemaSql = fs.readFileSync(path.join(process.cwd(), "supabase", "schema.sql"), "utf8");
    const rlsSql = fs.readFileSync(path.join(process.cwd(), "supabase", "rls-and-triggers.sql"), "utf8");
    expect(schemaSql).toContain("timestamptz");
    expect(schemaSql).toContain("jsonb");
    expect(rlsSql).toContain("set_updated_at");
    for (const table of TENANT_TABLES) {
      expect(schemaSql).toContain(`CREATE TABLE IF NOT EXISTS "${table}"`);
      expect(rlsSql).toContain(`ALTER TABLE ${table} ENABLE ROW LEVEL SECURITY`);
    }
    expect(schemaSql).toContain('CREATE INDEX IF NOT EXISTS "accounts_workspace_idx"');
    expect(schemaSql).toContain('CREATE INDEX IF NOT EXISTS "drafts_pending_review_idx"');
    expect(schemaSql).toContain('CREATE INDEX IF NOT EXISTS "sequence_steps_scheduled_idx"');
    expect(schemaSql).toContain('CREATE INDEX IF NOT EXISTS "events_workspace_created_idx"');
    expect(schemaSql).toContain('CREATE INDEX IF NOT EXISTS "people_account_idx"');
  });

  it("saves and loads brain documents with revision history", () => {
    const store = memoryStore();
    const content = fs.readFileSync(path.join(process.cwd(), "gtm-brain", "icp.md"), "utf8");
    expect(parseBrainFile("icp.md", content).ok).toBe(true);
    const saved = store.repo.saveBrainDocument(
      { workspaceId: "default", filename: "icp.md", content, diffSummary: "initial icp" },
      ctx,
    );
    expect(saved.version).toBe(1);
    expect(store.repo.getBrainDocument("default", "icp.md")?.content).toBe(content);
    store.repo.saveBrainDocument(
      { workspaceId: "default", filename: "icp.md", content, diffSummary: "rewrite icp" },
      ctx,
    );
    expect(store.repo.listBrainDocumentRevisions("default", "icp.md").map((row) => row.version)).toEqual([2, 1]);
    store.close();
  });

  it("loads brain files from disk when a directory is provided", () => {
    const brain = loadBrain({ dir: path.join(process.cwd(), "gtm-brain") });
    expect(brain.icp).toBeTruthy();
  });

  it("disables prepared statements for the Supabase transaction pooler", () => {
    const source = fs.readFileSync(path.join(process.cwd(), "src", "lib", "db", "postgres-client.ts"), "utf8");
    expect(source).toContain("prepare: false");
    expect(source).toContain("withWorkspaceContext");
    expect(source).toContain("set_config('app.workspace_id'");
  });
});
