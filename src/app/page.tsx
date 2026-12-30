import { connection } from "next/server";
import { Dashboard } from "@/components/dashboard";
import { inspectBrain } from "@/lib/brain/loader";
import { parseBrainFile } from "@/lib/brain/schemas";
import { getStore, isTestDataset } from "@/lib/db";
import { loadDraftsView } from "@/lib/drafting/view";
import { loadInboundView } from "@/lib/inbound/view";
import { loadProductionView } from "@/lib/production/view";
import { loadSettingsView } from "@/lib/costs/view";
import { loadOutboundView } from "@/lib/outbound/view";
import { getBounceHealth } from "@/lib/enrichment/bounce-health";
import { isQualifiedForEnrichment } from "@/lib/enrichment/waterfall";
import { loadProviderConfig, providerReady } from "@/lib/providers";
import { enrichmentReadiness, loadEnrichmentConfig } from "@/lib/providers/enrichment";
import { applyActiveWorkspaceFromCookie, getActiveWorkspaceId } from "@/lib/workspace/context";
import { activeWorkspace, listWorkspaces } from "@/lib/workspace/service";

export default async function Page({ searchParams }: PageProps<"/">) {
  await connection();
  const { tab } = await searchParams;
  getStore();
  await applyActiveWorkspaceFromCookie();
  const { repo, demo, path } = getStore();
  const workspace = activeWorkspace({ repo });
  const workspaces = listWorkspaces({ repo }).map((w) => ({ id: w.id, name: w.name, productName: w.productName }));
  const signals = repo.listSignals();
  const enrichmentConfig = loadEnrichmentConfig();
  const accounts = repo.listAccounts().map((account) => {
    const own = signals.filter((s) => s.accountId === account.id);
    const scores = own.map((s) => s.totalScore).filter((s): s is number => s !== null);
    const suppressed = repo.isDomainSuppressed(account.domain);
    return {
      ...account,
      suppressed,
      enrichable: !suppressed && account.qualificationStatus === "shortlisted" && isQualifiedForEnrichment(account, own, enrichmentConfig.caps.minSignalScore).ok,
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
  const brain = inspectBrain();
  const icp = parseBrainFile("icp.md", brain.find((f) => f.filename === "icp.md")!.content);
  const drafts = loadDraftsView(repo, demo);
  return (
    <Dashboard
      workspace={workspace}
      workspaces={workspaces}
      activeWorkspaceId={getActiveWorkspaceId()}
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
      brain={brain}
      minScore={icp.ok ? icp.file.data.min_score : null}
      drafts={drafts}
      outbound={loadOutboundView(repo, drafts.drafts, isTestDataset(path))}
      inbound={loadInboundView(repo, isTestDataset(path))}
      production={loadProductionView(repo)}
      settings={loadSettingsView(repo)}
      initialTab={typeof tab === "string" ? tab : undefined}
    />
  );
}
