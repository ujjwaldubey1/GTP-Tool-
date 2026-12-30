import "./env";
import { openStore } from "../src/lib/db";
import { normalizeDomain } from "../src/lib/domain/normalize";
import { generateDraftForAccount } from "../src/lib/drafting/engine";
import { DRAFT_FIXTURE_DOMAIN, seedDraftFixture } from "../src/lib/drafting/fixtures";
import { DeterministicDraftProvider, getDraftProvider } from "../src/lib/drafting/providers";

async function main() {
  const args = process.argv.slice(2);
  const dryRun = args.includes("--dry-run");
  const input = args.find((a) => a !== "--dry-run") ?? (dryRun ? DRAFT_FIXTURE_DOMAIN : "");
  const domain = normalizeDomain(input);
  if (!domain) {
    console.error("Usage: npm run draft:one -- <domain> [--dry-run]");
    process.exit(1);
  }
  const actor = process.env.GTM_OPERATOR?.trim() || "cli";
  const provider = dryRun ? new DeterministicDraftProvider() : getDraftProvider();
  const store = dryRun ? openStore(":memory:") : openStore();
  try {
    if (dryRun) seedDraftFixture(store.repo, actor);
    const account = store.repo.getAccountByDomain(dryRun ? DRAFT_FIXTURE_DOMAIN : domain);
    if (!account) {
      console.error(`${domain} is not in ${store.path}.`);
      process.exitCode = 1;
      return;
    }
    console.log(dryRun ? "DRY RUN: fictional fixture in an in-memory database. No API calls." : `DRAFTING -> ${store.path}`);
    if (dryRun && domain !== DRAFT_FIXTURE_DOMAIN) console.log(`Requested ${domain}; dry runs always use the ${DRAFT_FIXTURE_DOMAIN} fixture.`);
    console.log(`Provider: ${provider.name} (${provider.model})\n`);

    const report = await generateDraftForAccount(account.id, { repo: store.repo, actor, provider });
    for (const o of report.outcomes) {
      const b = o.brief;
      if (b) {
        console.log("Research brief");
        console.log(`  Company:  ${b.company.name} <${b.company.domain}>`);
        console.log(`  Contact:  ${b.contact.name}, ${b.contact.title ?? "no title"} (${b.contact.sourceUrl})`);
        console.log(`  Persona:  ${b.persona.title}${b.persona.matched ? ` (matched "${b.persona.matchedKeyword}")` : " (fallback)"}`);
        console.log(`  Signal:   ${b.signal.type} on ${b.signal.date}`);
        console.log(`            ${b.signal.whyNow}`);
        console.log(`  Proof:    ${b.proof.claim}`);
        console.log(`            ${b.proof.url} [${b.proof.id}: ${b.proof.reason}]`);
        console.log(`  Voice:    <= ${b.voice.maxWords} words, <= ${b.voice.maxSentences} sentences, ${b.voice.bannedPhrases.length} banned phrases\n`);
      }
      if (o.draft?.body && o.validation) {
        console.log(`Subject: ${o.draft.subject}\n`);
        console.log(o.draft.body);
        console.log(`\n${o.validation.wordCount} / ${o.validation.maxWords} words | ${o.validation.sentenceCount} / ${o.validation.maxSentences} sentences\n`);
        console.log("Validator");
        for (const c of o.validation.checks) console.log(`  ${c.passed ? "PASS" : "FAIL"}  ${c.label.padEnd(24)} ${c.detail}`);
        console.log("");
      }
      console.log(o.status === "pending_review" ? `Status: pending_review (draft #${o.draft!.id}, opportunity #${o.draft!.opportunityId})` : `${o.status === "skipped" ? "SKIPPED" : "DROP"}: ${o.reason}`);
      console.log("");
    }
    console.log(`Run #${report.run.id} ${report.run.status}. Generated ${report.generated}/${report.cap}. Nothing was sent.`);
  } finally {
    store.close();
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
