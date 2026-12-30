import "./env";
import { openStore } from "../src/lib/db";
import { normalizeDomain } from "../src/lib/domain/normalize";
import { enrichAccountContacts } from "../src/lib/enrichment/waterfall";
import { qualifyAccounts } from "../src/lib/qualification/engine";
import { loadProviderConfig } from "../src/lib/providers/config";
import {
  enrichmentReadiness,
  FIXTURE_DOMAIN,
  getEnrichmentProviders,
  getFixtureEnrichmentProviders,
  loadEnrichmentConfig,
} from "../src/lib/providers/enrichment";

async function main() {
  const args = process.argv.slice(2);
  const dryRun = args.includes("--dry-run");
  const overrideIndex = args.indexOf("--override");
  const operatorOverride = overrideIndex >= 0 ? args[overrideIndex + 1] : undefined;
  const rest = args.filter((a, i) => a !== "--dry-run" && (overrideIndex < 0 || (i !== overrideIndex && i !== overrideIndex + 1)));
  const input = rest[0] ?? (dryRun ? FIXTURE_DOMAIN : "");
  const domain = normalizeDomain(input);
  if (!domain || (overrideIndex >= 0 && !operatorOverride?.trim())) {
    console.error('Usage: npm run enrich:one -- <domain> [--dry-run] [--override "reason"]');
    process.exit(1);
  }
  const config = loadEnrichmentConfig();
  const actor = process.env.GTM_OPERATOR?.trim() || "cli";

  if (!dryRun) {
    const readiness = enrichmentReadiness(config, loadProviderConfig().exa.apiKey);
    if (!readiness.ready) {
      console.error(`Missing ${readiness.missing.join(", ")} in .env.local. Use --dry-run to try fixtures.`);
      process.exit(1);
    }
  }

  const store = dryRun ? openStore(":memory:") : openStore();
  try {
    if (dryRun) {
      store.repo.createAccount(
        { name: "Nova Vault", website: FIXTURE_DOMAIN, segment: "web3", sourceUrl: `https://blog.${FIXTURE_DOMAIN}/mainnet`, sourceDate: "2026-12-22" },
        { actor },
      );
    }
    const account = store.repo.getAccountByDomain(dryRun ? FIXTURE_DOMAIN : domain);
    if (!account) {
      console.error(`${domain} is not in ${store.path}. Run npm run trace:one -- ${domain} first.`);
      process.exitCode = 1;
      return;
    }
    const providers = dryRun ? getFixtureEnrichmentProviders() : getEnrichmentProviders();
    console.log(dryRun ? "DRY RUN: fictional fixture people and emails in an in-memory database. No API calls." : `LIVE ENRICHMENT -> ${store.path}`);
    if (dryRun && domain !== FIXTURE_DOMAIN) console.log(`Requested ${domain}; dry runs always use the ${FIXTURE_DOMAIN} fixture.`);
    console.log(`Account: ${account.name} <${account.domain}>`);
    console.log(`Waterfall: ${providers.finders.map((f) => f.name).join(" -> ")} | verifier: ${providers.verifier.name}\n`);

    if (!dryRun) {
      const [decision] = qualifyAccounts([account.id], { repo: store.repo, actor }).accounts;
      console.log(`Qualification: ${decision.status}${decision.score === null ? "" : ` (${decision.score})`}. ${decision.reasons[0]}\n`);
    }
    const report = await enrichAccountContacts(account.id, { repo: store.repo, providers, caps: config.caps, actor, operatorSelected: dryRun, operatorOverride });
    if (report.discovery) console.log(`People discovery (${report.discovery.providerName}): ${report.discovery.status}, ${report.discovery.resultSummary}`);
    for (const r of report.rejectedPeople) console.log(`  rejected ${r.name || "(unnamed)"}: ${r.reason}`);

    for (const { person, contactability, trail } of report.people) {
      console.log(`\n${person.name}, ${person.title ?? "no title"}`);
      console.log(`  source: ${person.sourceUrl}`);
      for (const step of trail) console.log(`  ${step.stage.padEnd(14)} ${step.providerName.padEnd(16)} ${step.status.padEnd(11)} ${step.resultSummary}`);
      const verification = !person.email && person.droppedEmail ? `invalid (dropped ${person.droppedEmail})` : person.emailVerificationStatus;
      console.log(`  email: ${person.email ?? "-"} | verification: ${verification} | contactability: ${contactability.status}`);
    }
    if (report.status !== "ok") {
      console.log(`Stopped: ${report.reason}`);
      process.exitCode = 1;
    }
    console.log(`\nRun #${report.runId ?? "-"} ${report.run?.status ?? report.status}. Enrichments: ${report.enrichmentsUsed}/${report.enrichmentLimit}.`);
  } finally {
    store.close();
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
