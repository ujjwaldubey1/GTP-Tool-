import "./env";
import { isTestDataset, openStore } from "../src/lib/db";
import { getInboundProvider } from "../src/lib/inbound/enrichment";
import { getInboundNotifier } from "../src/lib/inbound/notifier";
import { loadInboundConfig } from "../src/lib/inbound/routing";
import { handleInboundSubmission, inboundEmailSchema } from "../src/lib/inbound/service";

async function main() {
  const args = process.argv.slice(2);
  const dryRun = args.includes("--dry-run");
  const parsed = inboundEmailSchema.safeParse(args.find((a) => a !== "--dry-run"));
  if (!parsed.success) {
    console.error("Usage: npm run inbound:test -- <work-email> [--dry-run]");
    process.exit(1);
  }
  const store = dryRun ? openStore(":memory:") : openStore();
  try {
    const offline = dryRun || isTestDataset(store.path);
    const config = loadInboundConfig();
    const provider = offline ? undefined : getInboundProvider(config.timeoutMs);
    const notifier = offline ? undefined : getInboundNotifier();
    console.log(dryRun ? "DRY RUN: fictional fixtures in an in-memory database. No API calls." : `INBOUND -> ${store.path}`);
    console.log(`Enrichment: ${provider?.name ?? "dry-run-inbound"} | Notifier: ${notifier?.name ?? "dry-run-slack"} | Timeout: ${config.timeoutMs}ms\n`);

    const { lead, duplicate } = await handleInboundSubmission(parsed.data, {
      repo: store.repo,
      actor: process.env.GTM_OPERATOR?.trim() || "cli",
      dryRun: offline,
      provider,
      notifier,
    });
    if (duplicate) console.log("Duplicate submission inside the 5 minute window; showing the existing lead.\n");
    console.log(`Lead:        #${lead.id} ${lead.email}`);
    console.log(`Status:      ${lead.status}`);
    console.log(`Enrichment:  ${lead.enrichmentStatus} (${lead.enrichmentDurationMs === null ? "skipped" : `${lead.enrichmentDurationMs} ms`})`);
    console.log(`Route:       ${lead.routeBucket}`);
    console.log(`Owner:       ${lead.assignedOwner}`);
    if (lead.fallbackReason) console.log(`Fallback:    ${lead.fallbackReason}`);
    console.log(`Suppressed:  ${lead.suppressionFlag ? "yes" : "no"}`);
    console.log(`Slack:       ${lead.notificationStatus}${lead.notificationError ? ` (${lead.notificationError})` : ""}\n`);
    console.log(lead.briefText);
    console.log("\nNo outbound email was sent.");
  } finally {
    store.close();
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
