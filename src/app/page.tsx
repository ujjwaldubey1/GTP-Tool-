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
import { loadSequencesView } from "@/lib/outbound/sequences-view";
import { loadDeliverabilityView } from "@/lib/deliverability/view";
import { loadCrmSyncView } from "@/lib/crm/view";
import { getBounceHealth } from "@/lib/enrichment/bounce-health";
import { isQualifiedForEnrichment } from "@/lib/enrichment/waterfall";
import { loadProviderConfig, providerReady } from "@/lib/providers";
import { enrichmentReadiness, loadEnrichmentConfig } from "@/lib/providers/enrichment";
import { applyActiveWorkspaceFromCookie, getActiveWorkspaceId, runWithWorkspace } from "@/lib/workspace/context";
import { activeWorkspace, listWorkspaces } from "@/lib/workspace/service";
import { requirePageSession } from "@/lib/auth/guard";
import { isAuthEnabled } from "@/lib/auth/config";
import { publicUser } from "@/lib/auth/session";
import { runWithAuth } from "@/lib/auth/als";

export default async function Page({ searchParams }: PageProps<"/">) {
  await connection();
  const { tab } = await searchParams;
  getStore();
  const auth = await requirePageSession();
  await applyActiveWorkspaceFromCookie();
  if (auth) {
    return runWithAuth(
      { userId: auth.user.id, sessionId: auth.session.id, workspaceId: auth.workspaceId },
      () => runWithWorkspace(auth.workspaceId, () => renderDashboard(tab, auth)),
    );
  }
  return renderDashboard(tab, auth);
}

function renderDashboard(tab: string | string[] | undefined, auth: Awaited<ReturnType<typeof requirePageSession>>) {
  const { repo, demo, path } = getStore();
  const workspace = activeWorkspace({ repo });
  const allowed = auth ? new Set(repo.listWorkspaceMembersForUser(auth.user.id).map((row) => row.workspaceId)) : null;
  const workspaces = listWorkspaces({ repo })
    .filter((w) => !allowed || allowed.has(w.id))
    .map((w) => ({ id: w.id, name: w.name, productName: w.productName }));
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
  const firstSegment = icp.ok ? icp.file.data.segments[0]?.label : null;
  const discoverPlaceholder = workspace.onboardingCompleted && firstSegment
    ? `${firstSegment} hiring engineers 2026`.split(/\s+/).slice(0, 8).join(" ")
    : "B2B SaaS startups hiring engineers in 2026";
  const drafts = loadDraftsView(repo, demo);
  return (
    <Dashboard
      workspace={workspace}
      onboardingCompleted={workspace.onboardingCompleted}
      discoverPlaceholder={discoverPlaceholder}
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
      sequences={loadSequencesView(repo, isTestDataset(path))}
      deliverability={loadDeliverabilityView(repo)}
      inbound={loadInboundView(repo, isTestDataset(path))}
      production={loadProductionView(repo)}
      settings={loadSettingsView(repo)}
      crm={loadCrmSyncView(repo)}
      user={auth ? publicUser(auth.user) : isAuthEnabled() ? null : null}
      initialTab={typeof tab === "string" ? tab : undefined}
    />
  );
}
