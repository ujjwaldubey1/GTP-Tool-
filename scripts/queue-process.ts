import "./env";
import { openStore } from "../src/lib/db";
import { processSendQueue } from "../src/lib/outbound/queue";

async function main() {
  const dryRun = process.argv.includes("--dry-run") || process.env.ENABLE_LIVE_SEND !== "true";
  const store = openStore();
  const actor = process.env.GTM_OPERATOR?.trim() || "cli";
  try {
    const result = await processSendQueue(undefined, { repo: store.repo, actor, dryRun, manual: true });
    console.log(
      `${dryRun ? "DRY-RUN" : "LIVE"} QUEUE -> ${store.path}. sent=${result.sent} deferred=${result.deferred} canceled=${result.canceled} skipped=${result.skipped}. No unapproved email leaves this machine.`,
    );
    for (const line of result.details) console.log(line);
  } finally {
    store.close();
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
