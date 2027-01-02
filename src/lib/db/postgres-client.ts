import { drizzle, type PostgresJsDatabase } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { isPostgresUrl } from "./dialect";
import * as schema from "./schema.pg";

export type PgDb = PostgresJsDatabase<typeof schema>;

export type PostgresConnection = {
  db: PgDb;
  sql: ReturnType<typeof postgres>;
  close: () => Promise<void>;
};

export function requireDatabaseUrl(env: Record<string, string | undefined> = process.env): string {
  const url = env.DATABASE_URL?.trim() ?? "";
  if (!url) throw new Error("DATABASE_URL is missing");
  if (!isPostgresUrl(url)) throw new Error("DATABASE_URL must be a postgres:// or postgresql:// URI");
  return url;
}

export function requireMigrationUrl(env: Record<string, string | undefined> = process.env): string {
  const url = env.DIRECT_URL?.trim() || env.DATABASE_URL?.trim() || "";
  if (!url) throw new Error("DIRECT_URL or DATABASE_URL is missing");
  if (!isPostgresUrl(url)) throw new Error("DIRECT_URL must be a postgres:// or postgresql:// URI");
  return url;
}

function needsSsl(url: string): boolean {
  return /supabase\.co|pooler\.supabase\.com|sslmode=require/i.test(url);
}

/** Opens Supabase/Postgres. `prepare: false` is required for the transaction pooler on port 6543. Never logs the connection string. */
export function openPostgres(
  env: Record<string, string | undefined> = process.env,
  options: { migrate?: boolean } = {},
): PostgresConnection {
  const url = options.migrate ? requireMigrationUrl(env) : requireDatabaseUrl(env);
  const sql = postgres(url, {
    max: 1,
    ssl: needsSsl(url) ? "require" : undefined,
    idle_timeout: 5,
    connect_timeout: 10,
    prepare: false,
  });
  return {
    db: drizzle(sql, { schema }),
    sql,
    close: async () => {
      await sql.end({ timeout: 5 });
    },
  };
}

/** Sets `app.workspace_id` for the current transaction so RLS policies can isolate tenant rows. */
export async function withWorkspaceContext<T>(
  workspaceId: string,
  fn: (connection: PostgresConnection) => Promise<T>,
  env: Record<string, string | undefined> = process.env,
): Promise<T> {
  const connection = openPostgres(env);
  try {
    return await connection.sql.begin(async (tx) => {
      await tx`select set_config('app.workspace_id', ${workspaceId}, true)`;
      return fn({ ...connection, sql: tx as unknown as PostgresConnection["sql"] });
    });
  } finally {
    await connection.close();
  }
}
