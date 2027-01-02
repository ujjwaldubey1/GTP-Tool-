import "./env";
import { openStore } from "../src/lib/db";
import { pullWorkspaceFromCrm, pushWorkspaceToCrm } from "../src/lib/crm/service";
import { getActiveWorkspaceId } from "../src/lib/workspace/context";

const args = new Set(process.argv.slice(2));
const dryRun = args.has("--dry-run");
const push = args.has("--push") || (!args.has("--pull") && !args.has("--push"));
const pull = args.has("--pull");

const store = openStore();
const actor = process.env.GTM_OPERATOR?.trim() || "cli";

async function main() {
  const workspaceId = getActiveWorkspaceId();
  if (push) {
    const summary = await pushWorkspaceToCrm(workspaceId, { repo: store.repo, actor, dryRun });
    console.log(`CRM push provider=${summary.provider} pushed=${summary.pushed} skipped=${summary.skipped} errors=${summary.errors} capReached=${summary.capReached}`);
  }
  if (pull) {
    const summary = await pullWorkspaceFromCrm(workspaceId, { repo: store.repo, actor, dryRun });
    console.log(`CRM pull provider=${summary.provider} pulled=${summary.pulled}`);
  }
}

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.message : "crm sync failed");
    process.exitCode = 1;
  })
  .finally(() => store.close());
