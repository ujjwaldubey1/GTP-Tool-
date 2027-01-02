import Database from "better-sqlite3";
import { resolveDbPath } from "./client";
import { isPostgresUrl } from "./dialect";
import { openPostgres } from "./postgres-client";

/** FK-safe copy order. Circular columns are inserted null, then backfilled. */
export const SQLITE_TO_PG_TABLE_ORDER = [
  "workspaces",
  "workspace_state",
  "brain_documents",
  "brain_document_revisions",
  "users",
  "workspace_plans",
  "workspace_members",
  "sessions",
  "runs",
  "provider_raw_logs",
  "accounts",
  "people",
  "signals",
  "outreach_opportunities",
  "suppression",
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
] as const;

const BOOLEAN_COLUMNS: Record<string, string[]> = {
  inbound_leads: ["suppression_flag"],
  workspace_voice_settings: ["lowercase_subject", "no_exclamation_marks"],
  workspace_send_settings: ["auto_send_enabled", "weekdays_only", "bounce_breaker_paused"],
  workspace_plans: ["allow_live_send"],
  workspaces: ["onboarding_completed"],
};

const JSON_COLUMNS: Record<string, string[]> = {
  workspaces: ["do_not_pitch_json"],
  accounts: ["qualification_reasons_json"],
  provider_raw_logs: ["request_summary_json", "response_json"],
  enrichment_attempts: ["raw_response_json"],
  drafts: ["research_brief_json", "validator_checks_json"],
  inbound_leads: ["raw_enrichment_json"],
  enrichment_cache: ["payload_json"],
  workspace_voice_settings: ["custom_directives_json", "extra_banned_phrases_json"],
  domain_health_checks: ["recommendations_json"],
  events: ["details"],
};

const PRIMARY_KEYS: Record<string, string[]> = {
  workspaces: ["id"],
  workspace_state: ["id"],
  workspace_voice_settings: ["workspace_id"],
  workspace_send_settings: ["workspace_id"],
  workspace_plans: ["workspace_id"],
};

export type TableTransferPlan = { table: string; rows: number };

export type SqliteToPgPlan = {
  dryRun: boolean;
  sqlitePath: string;
  tables: TableTransferPlan[];
};

function quoteIdent(name: string): string {
  return `"${name.replace(/"/g, '""')}"`;
}

function convertValue(table: string, column: string, value: unknown): unknown {
  if (value === null || value === undefined) return null;
  if ((BOOLEAN_COLUMNS[table] ?? []).includes(column)) return value === true || value === 1 || value === "1";
  // postgres.js binds JS arrays as Postgres arrays. Keep JSON as text and cast to jsonb on insert.
  if ((JSON_COLUMNS[table] ?? []).includes(column)) return typeof value === "string" ? value : JSON.stringify(value);
  return value;
}

function placeholder(table: string, column: string, index: number): string {
  const base = `$${index + 1}`;
  return (JSON_COLUMNS[table] ?? []).includes(column) ? `${base}::jsonb` : base;
}

export function planSqliteToPg(sqlitePath = resolveDbPath()): SqliteToPgPlan {
  const sqlite = new Database(sqlitePath, { readonly: true, fileMustExist: true });
  try {
    const tables = SQLITE_TO_PG_TABLE_ORDER.map((table) => {
      const exists = sqlite.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(table);
      const rows = exists ? Number((sqlite.prepare(`SELECT COUNT(*) AS n FROM ${quoteIdent(table)}`).get() as { n: number }).n) : 0;
      return { table, rows };
    });
    return { dryRun: true, sqlitePath, tables };
  } finally {
    sqlite.close();
  }
}

export async function migrateSqliteToPg(options: { dryRun?: boolean; sqlitePath?: string; env?: Record<string, string | undefined> } = {}): Promise<SqliteToPgPlan> {
  const sqlitePath = options.sqlitePath ?? resolveDbPath();
  const plan = planSqliteToPg(sqlitePath);
  if (options.dryRun) return { ...plan, dryRun: true };

  const env = options.env ?? process.env;
  if (!isPostgresUrl(env.DIRECT_URL) && !isPostgresUrl(env.DATABASE_URL)) {
    throw new Error("DIRECT_URL or DATABASE_URL must be a postgres:// or postgresql:// URI");
  }
  const pg = openPostgres(env, { migrate: true });
  const sqlite = new Database(sqlitePath, { readonly: true, fileMustExist: true });
  try {
    const { migrate } = await import("drizzle-orm/postgres-js/migrator");
    await migrate(pg.db, { migrationsFolder: "drizzle-pg" });

    for (const table of SQLITE_TO_PG_TABLE_ORDER) {
      const exists = sqlite.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(table);
      if (!exists) continue;
      const columns = (sqlite.prepare(`PRAGMA table_info(${quoteIdent(table)})`).all() as { name: string }[]).map((col) => col.name);
      const rows = sqlite.prepare(`SELECT * FROM ${quoteIdent(table)}`).all() as Record<string, unknown>[];
      const pk = PRIMARY_KEYS[table] ?? ["id"];
      for (const row of rows) {
        const values = columns.map((column) => {
          if (table === "accounts" && column === "raw_log_id") return null;
          if (table === "sequence_steps" && column === "send_id") return null;
          return convertValue(table, column, row[column]);
        });
        const placeholders = columns.map((column, i) => placeholder(table, column, i)).join(", ");
        const conflict = pk.map(quoteIdent).join(", ");
        await pg.sql.unsafe(
          `INSERT INTO ${quoteIdent(table)} (${columns.map(quoteIdent).join(", ")}) VALUES (${placeholders}) ON CONFLICT (${conflict}) DO NOTHING`,
          values as never[],
        );
      }
      if (columns.includes("id")) {
        const sequence = (await pg.sql.unsafe(`SELECT pg_get_serial_sequence('${table}', 'id') AS seq`)) as { seq: string | null }[];
        if (sequence[0]?.seq) {
          await pg.sql.unsafe(`SELECT setval(pg_get_serial_sequence('${table}', 'id'), COALESCE((SELECT MAX(id) FROM ${quoteIdent(table)}), 1), true)`);
        }
      }
    }

    const accounts = sqlite.prepare("SELECT id, raw_log_id FROM accounts WHERE raw_log_id IS NOT NULL").all() as { id: number; raw_log_id: number }[];
    for (const row of accounts) {
      await pg.sql`UPDATE accounts SET raw_log_id = ${row.raw_log_id} WHERE id = ${row.id} AND raw_log_id IS NULL`;
    }
    const steps = sqlite.prepare("SELECT id, send_id FROM sequence_steps WHERE send_id IS NOT NULL").all() as { id: number; send_id: number }[];
    for (const row of steps) {
      await pg.sql`UPDATE sequence_steps SET send_id = ${row.send_id} WHERE id = ${row.id} AND send_id IS NULL`;
    }
    return { ...plan, dryRun: false };
  } finally {
    sqlite.close();
    await pg.close();
  }
}
