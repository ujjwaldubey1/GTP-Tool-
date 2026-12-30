import "./env";
import { loadBrain } from "../src/lib/brain/loader";
import { openStore } from "../src/lib/db";
import { qualifyAccounts } from "../src/lib/qualification/engine";
import { seedQualificationFixtures } from "../src/lib/qualification/fixtures";

const seed = process.argv.includes("--seed-25");
const actor = process.env.GTM_OPERATOR?.trim() || "cli";
const store = seed ? openStore(":memory:") : openStore();
const now = new Date();

try {
  const ids = seed ? seedQualificationFixtures(store.repo, loadBrain().suppression, now, actor) : undefined;
  console.log(seed ? "FIXTURE RUN: 25 fictional .example accounts in an in-memory database.\n" : `QUALIFICATION -> ${store.path}\n`);
  const report = qualifyAccounts(ids, { repo: store.repo, actor, now });
  const f = report.funnel;
  console.log(`Brain ${report.brainVersion} | min_score ${report.minScore} | ${report.suppressionAdded.length} suppression entries synced\n`);
  console.log("Stage          Count");
  console.log("-------------  -----");
  for (const [label, n] of [["Total", f.total], ["Suppressed", f.suppressed], ["Disqualified", f.disqualified], ["Hold", f.hold], ["Shortlisted", f.shortlisted]] as const) {
    console.log(`${label.padEnd(13)}  ${String(n).padStart(5)}`);
  }
  console.log(`\n${f.total} -> ${f.suppressed} suppressed -> ${f.disqualified} disqualified -> ${f.hold} hold -> ${f.shortlisted} shortlisted\n`);
  for (const a of report.accounts) {
    console.log(`${a.status.padEnd(12)} ${String(a.score ?? "-").padStart(3)}  ${a.domain.padEnd(36)} ${a.reasons[0]}`);
  }
  console.log(`\nRun #${report.run.id} ${report.run.status}.`);
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
} finally {
  store.close();
}
