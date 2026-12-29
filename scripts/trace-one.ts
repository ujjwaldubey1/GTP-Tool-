import "./env";
import { openStore } from "../src/lib/db";
import { traceOne } from "../src/lib/discovery/runs";
import { getProviders, loadProviderConfig, providerReady } from "../src/lib/providers";
import { createFixtureClient, FIXTURE_NOW } from "../src/lib/providers/fixtures";

async function main() {
  const args = process.argv.slice(2);
  const dryRun = args.includes("--dry-run");
  const target = args.filter((a) => a !== "--dry-run").join(" ").trim() || (dryRun ? "nova-vault.example" : "");
  if (!target) {
    console.error('Usage: npm run trace:one -- <domain-or-"4-8 keyword query"> [--dry-run]');
    process.exit(1);
  }

  const config = loadProviderConfig();
  if (!dryRun) {
    const ready = providerReady(config);
    if (!ready.ready) {
      console.error(`${ready.reason}. Add it to .env.local, or run with --dry-run to use fixtures.`);
      process.exit(1);
    }
  }

  const store = dryRun ? openStore(":memory:") : openStore();
  const providers = dryRun
    ? getProviders({ ...config, provider: "exa", exa: { ...config.exa, apiKey: null } }, { exaClient: createFixtureClient() })
    : getProviders(config);

  console.log(dryRun ? "DRY RUN: fictional fixture data in an in-memory database. No Exa calls." : `LIVE TRACE using ${config.provider} -> ${store.path}`);
  console.log(`Target: ${target}\n`);

  try {
    const result = await traceOne(
      { repo: store.repo, providers, caps: config.caps, actor: process.env.GTM_OPERATOR?.trim() || "cli", now: dryRun ? FIXTURE_NOW : undefined },
      target,
    );

    if (result.discovery) {
      console.log(`Discovery: ${result.discovery.status} (${result.discovery.reason}), raw log #${result.discovery.rawLogId ?? "-"}`);
      console.table(result.discovery.items.map((i) => ({ domain: i.label, outcome: i.outcome, source: i.sourceUrl, date: i.date, reason: i.reason })));
    }
    if (result.account) {
      const a = result.account;
      console.log(`Account: ${a.name} <${a.domain}> ICP fit ${a.icpFitScore ?? "n/a"}`);
      if (a.icpFitReasoning) console.log(`  ${a.icpFitReasoning}`);
    }
    if (result.signals) {
      console.log(`\nSignals: ${result.signals.status} (${result.signals.reason}), raw log #${result.signals.rawLogId ?? "-"}`);
      console.table(
        result.signals.items.map((i) => ({
          type: i.label,
          date: i.date ?? "-",
          score: i.record?.totalScore ?? "-",
          breakdown: i.record ? `${i.record.fitScore}/${i.record.timingScore}/${i.record.strengthScore}/${i.record.sourceScore}` : "-",
          outcome: i.outcome,
          reason: i.reason,
          url: i.sourceUrl ?? "-",
        })),
      );
      for (const i of result.signals.items) if (i.record?.whyNow) console.log(`- ${i.record.whyNow}`);
    }
    if (result.stoppedReason) console.log(`\nStopped: ${result.stoppedReason}`);
    console.log(`\nRun #${result.run.id} ${result.run.status}. Provider calls: ${result.callsUsed}/${result.callLimit}.`);
    if (result.stoppedReason) process.exitCode = 1;
  } finally {
    store.close();
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
