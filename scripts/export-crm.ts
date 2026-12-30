import "./env";
import fs from "node:fs";
import path from "node:path";
import { openStore } from "../src/lib/db";
import { exportCrmCsv } from "../src/lib/outbound/crm-export";

const store = openStore();
const actor = process.env.GTM_OPERATOR?.trim() || "cli";
try {
  const { csv, summary } = exportCrmCsv({ repo: store.repo, actor });
  const line = `${summary.total} records: ${summary.approved} approved, ${summary.sent} sent, ${summary.replied} replied`;
  if (process.argv.includes("--stdout")) {
    process.stdout.write(csv);
    console.error(line);
  } else {
    fs.mkdirSync("exports", { recursive: true });
    const file = path.join("exports", `crm-${new Date().toISOString().replace(/[:.]/g, "-")}.csv`);
    fs.writeFileSync(file, csv, "utf8");
    console.log(`Exported ${line} to ${file}`);
  }
} catch (error) {
  store.repo.logFailure({ actor }, "export", "export.crm", error);
  throw error;
} finally {
  store.close();
}
