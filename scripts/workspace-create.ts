import "./env";
import { createWorkspaceWithBrain } from "../src/lib/workspace/service";
import { openStore } from "../src/lib/db";

function arg(name: string): string {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 ? String(process.argv[index + 1] ?? "") : "";
}

const store = openStore();
try {
  const created = createWorkspaceWithBrain(
    {
      slug: arg("slug"),
      name: arg("name") || arg("slug"),
      productName: arg("product") || arg("name"),
      productUrl: arg("url"),
      tagline: arg("tagline"),
      icpSegments: arg("icp"),
      alternatives: arg("alternatives"),
      doNotPitch: arg("do-not-pitch"),
      suppressionDomains: arg("suppress"),
      proofs: arg("proof-claim") && arg("proof-url") ? [{ claim: arg("proof-claim"), url: arg("proof-url") }] : [],
    },
    { repo: store.repo, actor: process.env.GTM_OPERATOR?.trim() || "cli" },
  );
  console.log(`Created workspace ${created.slug} (${created.productName})`);
} catch (error) {
  console.error(error instanceof Error ? error.message : "workspace create failed");
  process.exitCode = 1;
} finally {
  store.close();
}
