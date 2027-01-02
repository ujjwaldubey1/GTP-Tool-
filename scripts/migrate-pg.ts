import "./env";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { openPostgres } from "../src/lib/db/postgres-client";

async function main() {
  const pg = openPostgres(process.env, { migrate: true });
  try {
    await migrate(pg.db, { migrationsFolder: "drizzle-pg" });
    console.log("Postgres migrations applied");
  } finally {
    await pg.close();
  }
}

main().catch((error) => {
  const err = error as Error & { cause?: Error };
  console.error(err.cause?.message || err.message || "postgres migration failed");
  process.exitCode = 1;
});
