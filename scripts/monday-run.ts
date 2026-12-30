import "./env";
import { isTestDataset, openStore } from "../src/lib/db";
import { seedMondayFixtures } from "../src/lib/production/fixtures";
import { runMondayLoop } from "../src/lib/production/monday-run";

async function main() {
  const dryRun = process.argv.includes("--dry-run");
  const actor = process.env.GTM_OPERATOR?.trim() || "cli";
  const store = dryRun ? openStore(":memory:") : openStore();
  try {
    if (dryRun) seedMondayFixtures(store.repo, actor);
    console.log(dryRun ? "DRY RUN: six fictional .example accounts in an in-memory database. No API calls.\n" : `MONDAY RUN -> ${store.path}\n`);
    const report = await runMondayLoop({ repo: store.repo, actor, dryRun: dryRun || isTestDataset(store.path) });
    const f = report.funnel;
    const rows: [string, number | string][] = [
      ["Accounts", f.total],
      ["Suppressed", f.suppressed],
      ["Disqualified", f.disqualified],
      ["Held", f.held],
      ["Qualified", f.qualified],
      ["Enriched", `${f.enriched}/${f.enrichmentCap}`],
      ["Deduped", f.deduped],
      ["Candidates", f.candidates],
      ["Capped", f.capped],
      ["Dropped", f.dropped],
      ["Queued", `${f.queued}/${f.draftCap}`],
    ];
    console.log("Monday funnel");
    for (const [label, value] of rows) console.log(`  ${label.padEnd(14)} ${String(value).padStart(6)}`);
    console.log(`  Enrichment: ${report.enrichmentNote}`);
    console.log(`  Drafts: ${report.draftProvider}\n`);

    const m = report.metrics;
    const metrics: [string, number | string][] = [
      ["rows_kept", m.rowsKept],
      ["drafts_queued", m.draftsQueued],
      ["sends_count", m.sendsCount],
      ["hard_bounces_count", m.hardBouncesCount],
      ["bounce_rate", `${(m.bounceRate * 100).toFixed(1)}%`],
      ["replies_count", m.repliesCount],
      ["opt_outs_count", m.optOutsCount],
      ["meetings_count", m.meetingsCount],
      ["inbound_count", m.inboundCount],
      ["inbound_median_ms", m.inboundMedianMs ?? "-"],
    ];
    console.log(`Weekly metrics (week of ${m.weekStart})`);
    for (const [label, value] of metrics) console.log(`  ${label.padEnd(20)} ${String(value).padStart(6)}`);
    console.log(`\nRun #${report.run.id} ${report.run.status}. ${f.queued} drafts await human approval. 0 emails sent.`);
  } finally {
    store.close();
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
