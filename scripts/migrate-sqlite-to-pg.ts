import "./env";
import { migrateSqliteToPg, planSqliteToPg } from "../src/lib/db/sqlite-to-pg";
import { resolveDbPath } from "../src/lib/db/client";

const dryRun = process.argv.includes("--dry-run");

async function main() {
  if (dryRun) {
    const plan = planSqliteToPg(resolveDbPath());
    console.log(`SQLite→Postgres dry-run (${plan.sqlitePath})`);
    console.log("Table order:");
    for (const row of plan.tables) console.log(`  ${row.table}: ${row.rows}`);
    console.log(`Tables: ${plan.tables.length}`);
    return;
  }
  const result = await migrateSqliteToPg({ dryRun: false });
  console.log("SQLite→Postgres transfer complete");
  for (const row of result.tables) console.log(`  ${row.table}: ${row.rows}`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : "sqlite to postgres migration failed");
  process.exitCode = 1;
});
