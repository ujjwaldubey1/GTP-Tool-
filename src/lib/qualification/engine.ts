import { loadBrain, syncSuppressionFromBrain, type Brain } from "../brain/loader";
import type { BrainData } from "../brain/schemas";
import { getStore, type Account, type Repository, type Run, type Signal } from "../db";
import type { QualificationStatus } from "../domain/constants";
import { domainAndParents, normalizeDate, normalizeDomain, normalizeUrl } from "../domain/normalize";

type Icp = BrainData<"icp.md">;
type SignalRules = BrainData<"signals.md">;

export type QualificationDecision = { status: QualificationStatus; score: number | null; reasons: string[] };
export type AccountQualification = QualificationDecision & { accountId: number; name: string; domain: string };
export type Funnel = { total: number; suppressed: number; disqualified: number; hold: number; shortlisted: number };
export type QualificationReport = {
  run: Run;
  funnel: Funnel;
  accounts: AccountQualification[];
  minScore: number;
  brainVersion: string;
  suppressionAdded: string[];
};

export type QualifyOptions = { repo?: Repository; actor?: string; brainDir?: string; now?: Date };

const key = (value: string) => value.trim().toLowerCase().replace(/[\s_]+/g, "-");
const words = (value: string) => ` ${value.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim()} `;

function hasPhrase(haystack: string, phrase: string): boolean {
  const needle = words(phrase);
  return needle.trim() !== "" && haystack.includes(needle);
}

export function findDisqualifiers(account: Account, signals: Signal[], icp: Icp): string[] {
  const segment = account.segment ? key(account.segment) : null;
  const domains = domainAndParents(account.domain);
  const text = words([account.name, account.segment ?? "", account.icpFitReasoning ?? "", ...signals.map((s) => s.description)].join(" | "));
  const matched: string[] = [];
  for (const rule of icp.disqualifiers) {
    if (rule.kind === "suppressed_domain") continue;
    const hit =
      rule.domains.find((d) => domains.includes(d)) ??
      rule.segments.find((s) => segment !== null && key(s) === segment) ??
      rule.keywords.find((k) => hasPhrase(text, k));
    if (hit) matched.push(`disqualifier ${rule.id}: ${rule.reason} (matched "${hit}")`);
  }
  return matched;
}

function ageDays(date: string, now: Date): number {
  const today = Date.parse(`${now.toISOString().slice(0, 10)}T00:00:00Z`);
  return Math.max(0, Math.round((today - Date.parse(`${date}T00:00:00Z`)) / 86_400_000));
}

function sourcePoints(url: string, accountDomain: string, rules: SignalRules["source"]): { score: number; label: string } {
  const host = normalizeDomain(url);
  if (!host) return { score: 0, label: "invalid" };
  const chain = domainAndParents(host);
  if (chain.includes(accountDomain)) return { score: rules.company_domain, label: "company_domain" };
  const group = rules.groups.find((g) => g.hosts.some((h) => chain.includes(h)));
  return group ? { score: group.score, label: group.name } : { score: rules.other, label: "other" };
}

export function scoreAccount(account: Account, signals: Signal[], icp: Icp, rules: SignalRules, now: Date): QualificationDecision {
  const segmentKey = account.segment ? key(account.segment) : null;
  const segment = segmentKey ? icp.segments.find((s) => s.match.some((m) => key(m) === segmentKey)) : undefined;

  const usable = signals.flatMap((signal) => {
    if (!normalizeUrl(signal.sourceUrl) || !normalizeDate(signal.signalDate, now)) return [];
    const rule = rules.signals.find((r) => r.type === signal.signalType || r.aliases.includes(signal.signalType));
    return rule ? [{ signal, rule, age: ageDays(signal.signalDate, now) }] : [];
  });
  const fresh = usable.filter((s) => s.age <= rules.stale_after_days);

  const scored = (segment ? fresh : [])
    .map(({ signal, rule, age }) => {
      const fit = (segment?.fit ?? 0) + rule.weight;
      const timing = age > rules.stale_after_days ? 0 : (rules.freshness.find((w) => age <= w.max_age_days)?.timing ?? 0);
      const evidence = signal.evidenceKind ?? "inferred";
      const extra = Math.min(Math.max(fresh.length - 1, 0) * rules.strength.per_extra_signal, rules.strength.max_extra);
      const strength = Math.min(20, rules.strength[evidence] + extra);
      const source = sourcePoints(signal.sourceUrl, account.domain, rules.source);
      return { signal, rule, age, fit, timing, strength, evidence, source, total: fit + timing + strength + source.score };
    })
    .sort((a, b) => b.total - a.total || a.rule.rank - b.rule.rank || b.signal.id - a.signal.id);

  const best = scored[0];
  const score = best?.total ?? 0;
  const blockers: string[] = [];
  if (!segment) blockers.push(`segment "${account.segment ?? "none"}" is not a target segment in icp.md`);
  if (!usable.length) blockers.push("no usable dated signal from signals.md");
  else if (!fresh.length) blockers.push(`stale: newest signal is ${Math.min(...usable.map((s) => s.age))} days old (limit ${rules.stale_after_days})`);
  if (best && score < icp.min_score) blockers.push(`score ${score} is below min_score ${icp.min_score}`);

  const detail: string[] = [];
  if (segment) detail.push(`segment ${segment.id}: ${segment.label} (+${segment.fit})`);
  if (best) {
    detail.push(
      `signal ${best.rule.type} (+${best.rule.weight}) on ${best.signal.signalDate}: ${best.signal.sourceUrl}`,
      `fit ${best.fit}/40, timing ${best.timing}/25 (${best.age}d old), strength ${best.strength}/20 (${best.evidence}), source ${best.source.score}/15 (${best.source.label})`,
    );
  }
  if (blockers.length) return { status: "hold", score, reasons: [...blockers, ...detail] };
  return { status: "shortlisted", score, reasons: [`score ${score} meets min_score ${icp.min_score}`, ...detail] };
}

export function qualifyAccounts(accountIds?: number[], options: QualifyOptions = {}): QualificationReport {
  const repo = options.repo ?? getStore().repo;
  const actor = options.actor ?? (process.env.GTM_OPERATOR?.trim() || "operator");
  const now = options.now ?? new Date();

  let brain: Brain;
  try {
    brain = loadBrain({ dir: options.brainDir });
  } catch (error) {
    repo.logFailure({ actor }, "brain", "qualification.run", error);
    throw error;
  }

  // count
  const candidates = accountIds
    ? [...new Set(accountIds)].map((id) => {
        const account = repo.getAccount(id);
        if (!account) throw new Error(`account ${id} not found`);
        return account;
      })
    : repo.listAccounts().sort((a, b) => a.id - b.id);

  const run = repo.startRun("qualification", { actor }, { target: `${candidates.length} accounts`, brainVersion: brain.version });
  const ctx = { actor, runId: run.id };
  const funnel: Funnel = { total: candidates.length, suppressed: 0, disqualified: 0, hold: 0, shortlisted: 0 };

  try {
    // suppress
    const sync = syncSuppressionFromBrain({ repo, actor, runId: run.id, dir: options.brainDir });
    const decisions = new Map<number, QualificationDecision>();
    const suppressionRule = brain.icp.disqualifiers.find((d) => d.kind === "suppressed_domain")?.id ?? "suppressed_domain";
    const remaining = candidates.filter((account) => {
      const entry = repo.findSuppressionForDomain(account.domain);
      if (!entry) return true;
      decisions.set(account.id, { status: "suppressed", score: null, reasons: [`${suppressionRule}: ${entry.value} is suppressed (${entry.reason})`] });
      return false;
    });

    const signalsByAccount = new Map<number, Signal[]>();
    for (const signal of repo.listSignals()) {
      const list = signalsByAccount.get(signal.accountId) ?? [];
      list.push(signal);
      signalsByAccount.set(signal.accountId, list);
    }

    // filter
    const survivors = remaining.filter((account) => {
      const matched = findDisqualifiers(account, signalsByAccount.get(account.id) ?? [], brain.icp);
      if (account.status === "disqualified") matched.push("account status is disqualified");
      if (!matched.length) return true;
      decisions.set(account.id, { status: "disqualified", score: null, reasons: matched });
      return false;
    });

    // score and shortlist
    for (const account of survivors) {
      const decision = scoreAccount(account, signalsByAccount.get(account.id) ?? [], brain.icp, brain.signals, now);
      if (account.status === "held") {
        decision.status = "hold";
        decision.reasons.unshift("account status is held");
      }
      decisions.set(account.id, decision);
    }

    const accounts = candidates.map((account): AccountQualification => {
      const decision = decisions.get(account.id)!;
      const saved = repo.recordQualification(
        { accountId: account.id, status: decision.status, score: decision.score, reasons: decision.reasons.map((r) => r.slice(0, 500)) },
        ctx,
      );
      if (!saved.record) throw new Error(`could not store qualification for ${account.domain}: ${saved.reason}`);
      const status = saved.record.qualificationStatus!;
      funnel[status]++;
      return {
        accountId: account.id,
        name: account.name,
        domain: account.domain,
        status,
        score: saved.record.qualificationScore,
        reasons: saved.record.qualificationReasons ?? [],
      };
    });

    repo.recordDecision(
      {
        entityType: "run",
        entityId: run.id,
        action: "qualification.funnel",
        outcome: "completed",
        reason: `${funnel.total} total, ${funnel.suppressed} suppressed, ${funnel.disqualified} disqualified, ${funnel.hold} hold, ${funnel.shortlisted} shortlisted`,
        details: { ...funnel, minScore: brain.icp.min_score, brainVersion: brain.version },
      },
      ctx,
    );
    const finished = repo.finishRun(
      { id: run.id, status: "completed", createdCount: 0, duplicateCount: 0, rejectedCount: funnel.disqualified, suppressedCount: funnel.suppressed },
      { actor },
    );
    return { run: finished, funnel, accounts, minScore: brain.icp.min_score, brainVersion: brain.version, suppressionAdded: sync.added };
  } catch (error) {
    repo.logFailure(ctx, "run", "qualification.run", error);
    repo.finishRun({ id: run.id, status: "failed", createdCount: 0, duplicateCount: 0, rejectedCount: 0, suppressedCount: 0 }, { actor });
    throw error;
  }
}

/** Funnel from the latest stored decisions. */
export function storedFunnel(accounts: Pick<Account, "qualificationStatus">[]): Funnel & { pending: number } {
  const funnel = { total: accounts.length, suppressed: 0, disqualified: 0, hold: 0, shortlisted: 0, pending: 0 };
  for (const a of accounts) funnel[a.qualificationStatus ?? "pending"]++;
  return funnel;
}
