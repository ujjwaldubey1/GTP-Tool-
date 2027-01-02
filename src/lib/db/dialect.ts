export type DbDialect = "sqlite" | "postgres";

/** Local SQLite stays the runtime store. Postgres is reported when DATABASE_URL is a Postgres URI. */
export function getDbDialect(env: Record<string, string | undefined> = process.env): DbDialect {
  if (env.VITEST || process.env.VITEST) return "sqlite";
  const url = env.DATABASE_URL?.trim() ?? "";
  return /^postgres(ql)?:\/\//i.test(url) ? "postgres" : "sqlite";
}

export function isPostgresUrl(url: string | undefined): boolean {
  return !!url?.trim() && /^postgres(ql)?:\/\//i.test(url.trim());
}
