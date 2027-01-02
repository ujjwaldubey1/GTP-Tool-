import { getTableName, is, Table } from "drizzle-orm";

export function exportedTableNames(mod: Record<string, unknown>): string[] {
  return Object.values(mod)
    .filter((value): value is Table => is(value, Table))
    .map((table) => getTableName(table))
    .sort();
}
