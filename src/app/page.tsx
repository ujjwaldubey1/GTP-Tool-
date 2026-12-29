import { connection } from "next/server";
import { Dashboard } from "@/components/dashboard";
import { getStore } from "@/lib/db";
import { getBounceHealth } from "@/lib/enrichment/bounce-health";
import { isQualifiedForEnrichment } from "@/lib/enrichment/waterfall";
import { loadProviderConfig, providerReady } from "@/lib/providers";
import { enrichmentReadiness, loadEnrichmentConfig } from "@/lib/providers/enrichment";

export default async function Page() {
  await connection();
  const { repo, demo, path } = getStore();
  const signals = repo.listSignals();
  const enrichmentConfig = loadEnrichmentConfig();
  const accounts = repo.listAccounts().map((account) => {
    const own = signals.filter((s) => s.accountId === account.id);
    const scores = own.map((s) => s.totalScore).filter((s): s is number => s !== null);
    const suppressed = repo.isDomainSuppressed(account.domain);
    return {
      ...account,
      suppressed,
      enrichable: !suppressed && isQualifiedForEnrichment(account, own, enrichmentConfig.caps.minSignalScore).ok,
      signalCount: own.length,
      topScore: scores.length ? Math.max(...scores) : null,
    };
  });
  const config = loadProviderConfig();
  const ready = demo ? { ready: false, reason: "Live provider calls are disabled on the demo dataset" } : providerReady(config);
  const byId = new Map(accounts.map((a) => [a.id, a]));
  const contacts = repo.listPeople().map((person) => ({
    ...person,
    company: byId.get(person.accountId)?.name ?? "",
    domain: byId.get(person.accountId)?.domain ?? "",
    contactability: repo.getPersonContactability(person.id),
  }));
  const readiness = enrichmentReadiness(enrichmentConfig, config.exa.apiKey);
  return (
    <Dashboard
      demo={demo}
      dbPath={path}
      operator={process.env.GTM_OPERATOR?.trim() || ""}
      stats={repo.getStats()}
      accounts={accounts}
      provider={{ name: config.provider, ...ready, ...config.caps }}
      contacts={contacts}
      bounce={getBounceHealth(repo)}
      enrichment={demo ? { live: false, missing: ["main dataset"] } : { live: readiness.ready, missing: readiness.missing }}
      suppression={repo.listSuppression()}
      events={repo.listEvents({ limit: 100 })}
    />
  );
}
