import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { drizzle, type BetterSQLite3Database } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import * as schema from "./schema";

export type Db = BetterSQLite3Database<typeof schema>;
export type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

export type Connection = {
  db: Db;
  path: string;
  migrate: () => void;
  close: () => void;
};

export const DEFAULT_DB_PATH = path.join("data", "gtm.db");
export const DEMO_DB_PATH = path.join("data", "demo.db");
export const SANDBOX_DB_PATH = "data/sandbox.db";
export const MIGRATIONS_DIR = path.join(process.cwd(), "drizzle");

export function resolveDbPath(): string {
  if (process.env.GTM_DATASET === "demo") return DEMO_DB_PATH;
  return process.env.GTM_DB_PATH?.trim() || DEFAULT_DB_PATH;
}

export function isDemoPath(dbPath: string): boolean {
  return path.resolve(dbPath) === path.resolve(DEMO_DB_PATH);
}

export function openConnection(dbPath: string): Connection {
  if (dbPath !== ":memory:") fs.mkdirSync(path.dirname(path.resolve(dbPath)), { recursive: true });
  const sqlite = new Database(dbPath);
  sqlite.pragma("foreign_keys = ON");
  sqlite.pragma("busy_timeout = 5000");
  if (dbPath !== ":memory:") sqlite.pragma("journal_mode = WAL");
  const db = drizzle(sqlite, { schema });
  return {
    db,
    path: dbPath,
    migrate: () => {
      // Table rebuilds need foreign keys off; they are checked again afterwards.
      sqlite.pragma("foreign_keys = OFF");
      try {
        migrate(db, { migrationsFolder: MIGRATIONS_DIR });
      } finally {
        sqlite.pragma("foreign_keys = ON");
      }
      if ((sqlite.pragma("foreign_key_check") as unknown[]).length > 0) {
        throw new Error("foreign key check failed after migration");
      }
    },
    close: () => sqlite.close(),
  };
}
