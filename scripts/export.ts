import "./env";
import fs from "node:fs";
import path from "node:path";
import { toCsv } from "../src/lib/csv";
import { DEMO_DB_PATH, openStore } from "../src/lib/db";

const demo = process.argv.includes("--demo");
const store = demo ? openStore(DEMO_DB_PATH) : openStore();
const ctx = { actor: process.env.GTM_OPERATOR?.trim() || "cli" };

try {
  const accounts = store.repo.listAccounts();
  const events = store.repo.listAllEvents();
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const dir = path.join("exports", `${store.demo ? "demo-" : ""}${stamp}`);
  fs.mkdirSync(dir, { recursive: true });

  const accountsFile = path.join(dir, "accounts.csv");
  const eventsFile = path.join(dir, "events.csv");
  fs.writeFileSync(
    accountsFile,
    toCsv(
      ["id", "domain", "name", "segment", "status", "sourceUrl", "sourceDate", "checkedAt", "createdAt", "updatedAt"],
      accounts,
    ),
  );
  fs.writeFileSync(
    eventsFile,
    toCsv(["id", "timestamp", "runId", "entityType", "entityId", "action", "outcome", "actor", "details"], events),
  );
  store.repo.recordExport({ dir, accounts: accounts.length, events: events.length }, ctx);
  console.log(`Exported ${accounts.length} accounts to ${accountsFile}`);
  console.log(`Exported ${events.length} events to ${eventsFile}`);
} catch (error) {
  store.repo.logFailure(ctx, "export", "export.csv", error);
  throw error;
} finally {
  store.close();
}
