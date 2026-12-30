import "./env";
import { openStore } from "../src/lib/db";
import { sendApprovedDraft } from "../src/lib/outbound/sender";

async function main() {
  if (!process.argv.includes("--dry-run")) {
    console.error("Usage: npm run send:approved -- --dry-run");
    process.exit(1);
  }
  const store = openStore();
  const actor = process.env.GTM_OPERATOR?.trim() || "cli";
  try {
    const approved = store.repo.listDrafts({ status: "approved" }).reverse();
    console.log(`DRY-RUN SEND -> ${store.path}. ${approved.length} approved drafts. No email leaves this machine.`);
    for (const draft of approved) {
      const result = await sendApprovedDraft(draft.id, { repo: store.repo, actor, dryRun: true });
      console.log(result.ok ? `draft #${draft.id}: ${result.send.status} to ${result.send.recipientEmail}` : `draft #${draft.id}: blocked ${result.code} (${result.detail})`);
      if (!result.ok && result.code === "cap_reached") break;
    }
  } finally {
    store.close();
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
