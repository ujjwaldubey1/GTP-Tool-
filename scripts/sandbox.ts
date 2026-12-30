import "./env";
import { openStore, SANDBOX_DB_PATH } from "../src/lib/db";
import { generateDraftsBatch } from "../src/lib/drafting/engine";
import { SANDBOX_FIXTURES, seedDraftFixture } from "../src/lib/drafting/fixtures";
import { DeterministicDraftProvider } from "../src/lib/drafting/providers";

async function main() {
  const store = openStore(SANDBOX_DB_PATH);
  try {
    const actor = "sandbox-seed";
    const fresh = SANDBOX_FIXTURES.filter((f) => !store.repo.getAccountByDomain(f.domain)).map((f) => seedDraftFixture(store.repo, actor, f));
    if (fresh.length) {
      const targets = fresh.flatMap((a) => store.repo.listPeople(a.id).map((p) => ({ accountId: a.id, personId: p.id })));
      const report = await generateDraftsBatch(targets, { repo: store.repo, actor, provider: new DeterministicDraftProvider(), maxDrafts: 10 });
      console.log(`Created ${report.outcomes.filter((o) => o.status === "pending_review").length} fictional drafts in ${store.path}.`);
    } else console.log(`${store.path} is already seeded.`);
    console.log(`Open it in PowerShell with: $env:GTM_DB_PATH="${SANDBOX_DB_PATH}"; npm run dev`);
  } finally {
    store.close();
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
