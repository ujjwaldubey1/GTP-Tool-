import "./env";
import { openStore } from "../src/lib/db";
import { checkDomainHealth, runAndSaveDomainHealthCheck } from "../src/lib/deliverability/dns-health";

function argValue(flag: string): string | undefined {
  const index = process.argv.indexOf(flag);
  if (index === -1) return undefined;
  return process.argv[index + 1];
}

async function main() {
  const domain = process.argv.slice(2).find((value) => !value.startsWith("--") && value !== argValue("--selector"));
  if (!domain) {
    console.error("Usage: npm run dns:check -- <domain> [--selector <name>]");
    process.exit(1);
  }
  const selector = argValue("--selector");
  const store = openStore();
  const actor = process.env.GTM_OPERATOR?.trim() || "cli";
  try {
    const saved = await runAndSaveDomainHealthCheck(undefined, domain, {
      repo: store.repo,
      actor,
      dkimSelectors: selector ? [selector] : undefined,
    });
    console.log(`DNS ${saved.domain}: ${saved.overallStatus} score=${saved.score}`);
    console.log(`SPF ${saved.spfStatus}${saved.spfRecord ? ` · ${saved.spfRecord}` : ""}`);
    console.log(`DMARC ${saved.dmarcStatus}${saved.dmarcPolicy ? ` · p=${saved.dmarcPolicy}` : ""}`);
    console.log(`DKIM ${saved.dkimStatus}${saved.dkimSelectorMatched ? ` · ${saved.dkimSelectorMatched}` : ""}`);
    for (const tip of saved.recommendationsJson) console.log(`- ${tip}`);
  } catch (error) {
    const fallback = await checkDomainHealth(domain, { dkimSelectors: selector ? [selector] : undefined }).catch(() => null);
    if (fallback) {
      console.log(`DNS ${fallback.domain}: ${fallback.overallStatus} score=${fallback.score} (not saved)`);
    }
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  } finally {
    store.close();
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
