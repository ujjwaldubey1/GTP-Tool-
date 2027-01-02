"use client";

import { useEffect, useMemo, useState } from "react";
import { ExternalLinkIcon, RadarIcon, SearchIcon, UsersIcon } from "lucide-react";
import { enrichContactsAction, traceSignalsAction, type EnrichActionResult, type SignalActionResult } from "@/app/actions";
import { BounceHealthCard, ContactsPanel, EnrichmentResultDrawer, type ContactRow } from "@/components/contacts-panel";
import type { BounceHealth } from "@/lib/enrichment/bounce-health";
import { BrainEditor } from "@/components/brain-editor";
import { DraftsPanel } from "@/components/drafts-panel";
import { ApprovalQueue, pill, TONE } from "@/components/approval-queue";
import { SentPanel } from "@/components/sent-panel";
import { SequencesPanel } from "@/components/sequences-panel";
import type { SequencesView } from "@/lib/outbound/sequences-view";
import { DeliverabilityPanel } from "@/components/deliverability-panel";
import type { DeliverabilityView } from "@/lib/deliverability/view";
import { InboundPanel } from "@/components/inbound-panel";
import type { InboundView } from "@/lib/inbound/view";
import { OpsPanel } from "@/components/ops-panel";
import { SettingsPanel } from "@/components/settings-panel";
import type { SettingsView } from "@/lib/costs/view";
import type { CrmSyncView } from "@/lib/crm/view";
import type { ProductionView } from "@/lib/production/view";
import type { OutboundView } from "@/lib/outbound/view";
import type { DraftsView } from "@/lib/drafting/view";
import { QualificationBadge, QualificationDrawer, QualificationPanel } from "@/components/qualification-panel";
import type { BrainFileView } from "@/lib/brain/loader";
import { DiscoverPanel, type ProviderStatus } from "@/components/discover-panel";
import { SignalsDrawer } from "@/components/signals-drawer";
import { ImportPanel } from "@/components/import-panel";
import { EmptyState, OutcomeBadge, Panel } from "@/components/outcome-badge";
import { SuppressionPanel } from "@/components/suppression-panel";
import { Timeline } from "@/components/timeline";
import { WorkspaceSwitcher } from "@/components/workspace-switcher";
import { UserMenu } from "@/components/user-menu";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { Account, EventLogEntry, Suppression } from "@/lib/db";
import type { Outcome } from "@/lib/domain/constants";
import { cn } from "@/lib/utils";

type Props = {
  workspace: { name: string; productName: string };
  onboardingCompleted: boolean;
  discoverPlaceholder: string;
  workspaces: { id: string; name: string; productName: string }[];
  activeWorkspaceId: string;
  demo: boolean;
  dbPath: string;
  operator: string;
  stats: {
    accounts: number;
    suppressed: number;
    duplicatesPrevented: number;
    errors: number;
    eventsByOutcome: Partial<Record<Outcome, number>>;
  };
  accounts: (Account & { suppressed: boolean; signalCount: number; topScore: number | null; enrichable: boolean })[];
  provider: ProviderStatus;
  contacts: ContactRow[];
  bounce: BounceHealth;
  enrichment: { live: boolean; missing: string[] };
  suppression: Suppression[];
  events: EventLogEntry[];
  brain: BrainFileView[];
  minScore: number | null;
  drafts: DraftsView;
  outbound: OutboundView;
  sequences: SequencesView;
  deliverability: DeliverabilityView;
  inbound: InboundView;
  production: ProductionView;
  settings: SettingsView;
  crm: CrmSyncView;
  user: { id: number; email: string; name: string } | null;
  initialTab?: string;
};

const TABS = [
  { id: "workspace", label: "Workspace" },
  { id: "qualification", label: "Qualification" },
  { id: "drafts", label: "Drafts" },
  { id: "approval", label: "Approval Queue" },
  { id: "sent", label: "Sent & Replies" },
  { id: "sequences", label: "Sequences & Queue" },
  { id: "deliverability", label: "Deliverability" },
  { id: "inbound", label: "Inbound" },
  { id: "ops", label: "Weekly & Ops" },
  { id: "settings", label: "Settings & Costs" },
  { id: "brain", label: "Brain" },
] as const;

export function Dashboard({ workspace, onboardingCompleted, discoverPlaceholder, workspaces, activeWorkspaceId, demo, dbPath, operator, stats, accounts, provider, contacts, bounce, enrichment, suppression, events, brain, minScore, drafts, outbound, sequences, deliverability, inbound, production, settings, crm, user, initialTab }: Props) {
  const [tab, setTab] = useState<(typeof TABS)[number]["id"]>(TABS.find((t) => t.id === initialTab)?.id ?? "workspace");
  const [reasonsId, setReasonsId] = useState<number | null>(null);
  const [enriching, setEnriching] = useState(false);
  const [enrichResult, setEnrichResult] = useState<EnrichActionResult | null>(null);

  async function enrich(id: number) {
    if (enriching) return;
    setEnrichResult(null);
    setEnriching(true);
    try {
      setEnrichResult(await enrichContactsAction(id));
    } catch {
      setEnrichResult({ ok: false, error: "Request failed. Check that the local server is running." });
    } finally {
      setEnriching(false);
    }
  }

  const [search, setSearch] = useState("");
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [selected, setSelected] = useState<number | null>(null);
  const [openId, setOpenId] = useState<number | null>(null);
  const [tracingId, setTracingId] = useState<number | null>(null);
  const [trace, setTrace] = useState<{ id: number; result: SignalActionResult } | null>(null);
  const [version, setVersion] = useState(0);

  function openAccount(id: number) {
    setTrace(null);
    setOpenId(id);
  }

  async function traceSignals(id: number) {
    if (tracingId !== null) return;
    setOpenId(id);
    setTrace(null);
    setTracingId(id);
    try {
      setTrace({ id, result: await traceSignalsAction(id) });
    } catch {
      setTrace({ id, result: { ok: false, error: "Request failed. Check that the local server is running." } });
    } finally {
      setTracingId(null);
      setVersion((v) => v + 1);
    }
  }

  const openAccountRow = accounts.find((a) => a.id === openId);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPaletteOpen((open) => !open);
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return accounts;
    return accounts.filter((a) => [a.name, a.domain, a.segment ?? ""].some((v) => v.toLowerCase().includes(q)));
  }, [accounts, search]);

  const cards = [
    { label: "Total accounts", value: stats.accounts },
    { label: "Suppressed entries", value: stats.suppressed },
    { label: "Duplicates prevented", value: stats.duplicatesPrevented },
    { label: "Errors", value: stats.errors, alert: stats.errors > 0 },
  ];

  return (
    <div className="min-h-screen">
      <header className="sticky top-0 z-10 border-b bg-background/90 backdrop-blur">
        <div className="mx-auto flex h-12 max-w-7xl items-center justify-between gap-2 px-4 sm:gap-4 sm:px-6">
          <div className="flex min-w-0 items-center gap-1.5 sm:gap-2.5">
            <span aria-hidden className="size-2.5 rounded-sm bg-primary" />
            <h1 className="hidden text-sm font-semibold tracking-tight sm:block">GTM Agent</h1>
            <WorkspaceSwitcher workspaces={workspaces} activeId={activeWorkspaceId} />
            {demo && <Badge variant="destructive">DEMO DATA</Badge>}
            <span className="hidden truncate text-xs text-muted-foreground lg:inline">{workspace.productName}</span>
            <nav aria-label="Views" className="flex items-center gap-0.5 overflow-x-auto [scrollbar-width:none] sm:ml-3">
              {TABS.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  aria-current={tab === t.id ? "page" : undefined}
                  onClick={() => setTab(t.id)}
                  className={cn("rounded-md px-1.5 py-1 text-xs whitespace-nowrap text-muted-foreground hover:text-foreground sm:px-2", tab === t.id && "bg-muted text-foreground")}
                >
                  {t.label}
                </button>
              ))}
            </nav>
          </div>
          <div className="flex items-center gap-2">
            {user && <UserMenu name={user.name} email={user.email} />}
            <Button variant="outline" size="sm" onClick={() => setPaletteOpen(true)} aria-label="Search accounts" className="text-muted-foreground">
              <SearchIcon />
              <span className="hidden sm:inline">Search accounts</span>
              <kbd className="hidden rounded border px-1 font-mono text-[10px] sm:inline">Ctrl K</kbd>
            </Button>
          </div>
        </div>
      </header>

      {demo && (
        <div className="border-b border-red-500/20 bg-red-500/10 px-4 py-2 text-center text-xs text-red-200">
          Demo dataset ({dbPath}). All records are fictional and stored separately from the main database.
        </div>
      )}

      {!onboardingCompleted && (
        <div className="border-b border-amber-500/20 bg-amber-500/10 px-4 py-2 text-center text-xs text-amber-100">
          Product setup is incomplete.{" "}
          <a href="/onboarding" className="underline underline-offset-2">
            Configure your product
          </a>{" "}
          so Discover, Qualification, Drafts and Inbound follow your ICP and proof. Drafts stay dropped with <span className="font-mono">product_not_configured</span> until Brain proof has a verified claim.
        </div>
      )}

      <main className="mx-auto grid max-w-7xl gap-4 px-4 py-6 sm:px-6">
        <div hidden={tab !== "brain"}>
          <BrainEditor files={brain} />
        </div>
        {tab === "drafts" && <DraftsPanel view={drafts} />}
        <div hidden={tab !== "approval"}>
          <ApprovalQueue view={outbound} />
        </div>
        {tab === "sent" && <SentPanel view={outbound} bounce={bounce} crm={crm} />}
        {tab === "sequences" && <SequencesPanel view={sequences} />}
        {tab === "deliverability" && <DeliverabilityPanel view={deliverability} />}
        {tab === "inbound" && <InboundPanel view={inbound} />}
        {tab === "ops" && <OpsPanel view={production} />}
        {tab === "settings" && <SettingsPanel view={settings} />}
        {tab === "qualification" && <QualificationPanel accounts={accounts} minScore={minScore} onOpen={setReasonsId} />}
        <div hidden={tab !== "workspace"} className="grid gap-4">
        <div className="flex flex-wrap gap-1.5" aria-label="Provider status">
          {(
            [
              ["Exa", production.health.integrations.exaConfigured],
              ["Hunter", production.health.integrations.hunterConfigured],
              ["ZeroBounce", production.health.integrations.zerobounceConfigured],
            ] as const
          ).map(([label, live]) => (
            <span key={label} className={cn(pill, !demo && live ? TONE.sky : TONE.amber)}>
              {label} {!demo && live ? "Live" : "Dry-run"}
            </span>
          ))}
        </div>
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
          {cards.map((card) => (
            <div key={card.label} className="rounded-lg border bg-card px-4 py-3">
              <p className="text-xs text-muted-foreground">{card.label}</p>
              <p className={cn("mt-1 text-2xl font-semibold tabular-nums tracking-tight", card.alert && "text-red-300")}>
                {card.value}
              </p>
            </div>
          ))}
          <BounceHealthCard health={bounce} />
        </div>

        <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_24rem]">
          <div className="grid min-w-0 gap-4">
            <Panel
              title={`Accounts${accounts.length ? ` (${visible.length})` : ""}`}
              action={
                <div className="relative w-48 sm:w-64">
                  <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
                  <Input
                    aria-label="Filter accounts"
                    placeholder="Filter accounts…"
                    value={search}
                    onChange={(e) => {
                      setSearch(e.target.value);
                      setSelected(null);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Escape") setSearch("");
                    }}
                    className="h-7 pl-8 text-xs"
                  />
                </div>
              }
            >
              {accounts.length === 0 ? (
                <EmptyState title="No accounts yet" hint="Upload a CSV of prospect accounts to start building your list." />
              ) : visible.length === 0 ? (
                <EmptyState title="No matching accounts" hint={`Nothing matches "${search}".`} />
              ) : (
                <div className="max-h-[28rem] overflow-auto">
                  <Table className="text-xs">
                    <TableHeader>
                      <TableRow className="hover:bg-transparent">
                        <TableHead className="pl-4">Account</TableHead>
                        <TableHead>Segment</TableHead>
                        <TableHead>Status</TableHead>
                        <TableHead>Source</TableHead>
                        <TableHead className="text-right">Source date</TableHead>
                        <TableHead className="pr-4 text-right">Signals</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {visible.map((a) => (
                        <TableRow key={a.id} className={cn(selected === a.id && "bg-primary/10")}>
                          <TableCell className="pl-4">
                            <button type="button" onClick={() => openAccount(a.id)} className="font-medium hover:underline">
                              {a.name}
                            </button>
                            <div className="font-mono text-[11px] text-muted-foreground">{a.domain}</div>
                          </TableCell>
                          <TableCell className="text-muted-foreground">{a.segment ?? "—"}</TableCell>
                          <TableCell>
                            <div className="flex flex-col items-start gap-1">
                              {a.suppressed ? <OutcomeBadge outcome="suppressed" /> : <Badge variant="outline">{a.status}</Badge>}
                              {a.qualificationStatus && <QualificationBadge account={a} onOpen={setReasonsId} />}
                            </div>
                          </TableCell>
                          <TableCell>
                            <a
                              href={a.sourceUrl}
                              target="_blank"
                              rel="noreferrer noopener"
                              className="inline-flex max-w-48 items-center gap-1 text-muted-foreground hover:text-foreground"
                              title={a.sourceUrl}
                            >
                              <span className="truncate">{a.sourceUrl.replace(/^https?:\/\//, "")}</span>
                              <ExternalLinkIcon className="size-3 shrink-0" />
                            </a>
                          </TableCell>
                          <TableCell className="text-right font-mono text-[11px] text-muted-foreground">{a.sourceDate}</TableCell>
                          <TableCell className="pr-4 text-right">
                            <div className="flex flex-col items-end gap-1">
                              <div className="flex items-center justify-end gap-2">
                                {a.signalCount > 0 && (
                                  <button type="button" onClick={() => openAccount(a.id)} className="font-mono text-[11px] text-muted-foreground hover:text-foreground" aria-label={`View signals for ${a.name}`}>
                                    {a.signalCount}
                                    {a.topScore !== null ? ` · ${a.topScore}` : ""}
                                  </button>
                                )}
                                <Button
                                  size="xs"
                                  variant="outline"
                                  disabled={a.suppressed || tracingId !== null}
                                  title={a.suppressed ? "Suppressed accounts are not traced" : provider.reason ?? undefined}
                                  onClick={() => traceSignals(a.id)}
                                >
                                  <RadarIcon />
                                  Trace Signals
                                </Button>
                              </div>
                              {a.enrichable && (
                                <Button
                                  size="xs"
                                  variant="outline"
                                  disabled={enriching}
                                  title={enrichment.live ? undefined : `Dry run only. Missing: ${enrichment.missing.join(", ")}`}
                                  onClick={() => enrich(a.id)}
                                >
                                  <UsersIcon />
                                  Enrich Contacts
                                  {!enrichment.live && <span className="text-amber-300">(dry run)</span>}
                                </Button>
                              )}
                            </div>
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              )}
            </Panel>
            <ContactsPanel contacts={contacts} />
            <DiscoverPanel provider={provider} onOpenAccount={openAccount} placeholder={discoverPlaceholder} />
            <Timeline initial={events} counts={stats.eventsByOutcome} />
          </div>
          <div className="grid min-w-0 gap-4">
            <ImportPanel />
            <SuppressionPanel entries={suppression} operator={operator} />
          </div>
        </div>
        </div>
      </main>

      <QualificationDrawer account={accounts.find((a) => a.id === reasonsId)} onClose={() => setReasonsId(null)} />

      <EnrichmentResultDrawer result={enrichResult} pending={enriching} onClose={() => setEnrichResult(null)} />

      <SignalsDrawer
        accountId={openId}
        version={version}
        tracing={tracingId !== null}
        traceResult={trace && trace.id === openId ? trace.result : null}
        canTrace={!!openAccountRow && !openAccountRow.suppressed}
        onTrace={traceSignals}
        onClose={() => setOpenId(null)}
      />

      <Dialog open={paletteOpen} onOpenChange={setPaletteOpen}>
        <DialogContent className="top-1/4 translate-y-0 overflow-hidden rounded-xl p-0" showCloseButton={false}>
          <DialogTitle className="sr-only">Search accounts</DialogTitle>
          <DialogDescription className="sr-only">Find an account by name, domain or segment</DialogDescription>
          <Command>
            <CommandInput placeholder="Search accounts by name, domain or segment…" />
            <CommandList>
              <CommandEmpty>{accounts.length === 0 ? "No accounts yet. Import a CSV first." : "No accounts found."}</CommandEmpty>
              {accounts.length > 0 && (
                <CommandGroup heading="Accounts">
                  {accounts.map((a) => (
                    <CommandItem
                      key={a.id}
                      value={`${a.name} ${a.domain} ${a.segment ?? ""}`}
                      onSelect={() => {
                        setTab("workspace");
                        setSearch(a.domain);
                        setSelected(a.id);
                        setPaletteOpen(false);
                      }}
                    >
                      <span className="font-medium">{a.name}</span>
                      <span className="truncate font-mono text-xs text-muted-foreground">{a.domain}</span>
                    </CommandItem>
                  ))}
                </CommandGroup>
              )}
            </CommandList>
          </Command>
        </DialogContent>
      </Dialog>
    </div>
  );
}
