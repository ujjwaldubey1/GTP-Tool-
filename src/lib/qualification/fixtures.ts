import type { BrainData } from "../brain/schemas";
import type { Repository } from "../db";
import type { EvidenceKind, SignalType } from "../domain/constants";

type Fixture = {
  domain: string;
  name: string;
  segment: string;
  reasoning?: string;
  signals: { type: SignalType; age: number; evidence?: EvidenceKind; host?: string }[];
};

const daysAgo = (now: Date, days: number) => new Date(now.getTime() - days * 86_400_000).toISOString().slice(0, 10);

/** 25 fictional accounts: 3 suppressed, 4 disqualified, 8 held, 10 shortlisted with the default brain. */
export function qualificationFixtures(suppression: BrainData<"suppression.md">): { fixtures: Fixture[]; extraSuppression: string[] } {
  const listed = suppression.entries.filter((e) => e.type === "domain" && e.value.endsWith(".example")).map((e) => e.value).slice(0, 3);
  const extraSuppression: string[] = [];
  while (listed.length < 3) {
    const domain = `blocked-${listed.length + 1}.example`;
    listed.push(domain);
    extraSuppression.push(domain);
  }

  const fixtures: Fixture[] = listed.map((domain, i) => ({
    domain, name: `Suppressed ${i + 1}`, segment: "web3", signals: [{ type: "contract_deployment", age: 2 }],
  }));

  fixtures.push(
    { domain: "shield-audits.example", name: "Shield Audits", segment: "audit-firm", signals: [{ type: "launch_or_funding", age: 3 }] },
    { domain: "scanly.example", name: "Scanly", segment: "web3", reasoning: "Sells a smart contract scanner to protocols", signals: [{ type: "contract_deployment", age: 4 }] },
    { domain: "reviewco.example", name: "ReviewCo", segment: "security-vendor", signals: [{ type: "security_hiring", age: 5 }] },
    { domain: "paperchain.example", name: "Paperchain", segment: "idea-stage", signals: [{ type: "launch_or_funding", age: 6 }] },
  );

  for (let i = 1; i <= 5; i++) {
    fixtures.push({ domain: `stale-${i}.example`, name: `Stale Protocol ${i}`, segment: "defi", signals: [{ type: "contract_deployment", age: 70 + i * 10 }] });
  }
  fixtures.push(
    { domain: "quiet-saas.example", name: "Quiet SaaS", segment: "saas", signals: [{ type: "category_incident", age: 45, evidence: "inferred", host: "blog.example" }] },
    { domain: "no-signal.example", name: "No Signal", segment: "web3", signals: [] },
    { domain: "bakery.example", name: "Corner Bakery", segment: "retail", signals: [{ type: "launch_or_funding", age: 3 }] },
  );

  const strong: [string, SignalType][] = [
    ["defi", "contract_deployment"], ["web3", "launch_or_funding"], ["pre-mainnet", "contract_deployment"],
    ["defi", "security_hiring"], ["ai-agents", "launch_or_funding"], ["fintech", "security_hiring"],
    ["saas", "new_security_leader"], ["web3", "contract_deployment"], ["token-launch", "launch_or_funding"],
    ["vibe-coded", "launch_or_funding"],
  ];
  strong.forEach(([segment, type], i) => {
    fixtures.push({ domain: `fresh-${i + 1}.example`, name: `Fresh Team ${i + 1}`, segment, signals: [{ type, age: 1 + i }] });
  });
  return { fixtures, extraSuppression };
}

export function seedQualificationFixtures(repo: Repository, suppression: BrainData<"suppression.md">, now: Date, actor: string): number[] {
  const ctx = { actor };
  const { fixtures, extraSuppression } = qualificationFixtures(suppression);
  const ids = fixtures.map((f) => {
    const created = repo.createAccount(
      { name: f.name, website: f.domain, segment: f.segment, sourceUrl: `https://${f.domain}/about`, sourceDate: daysAgo(now, 1), icpFitReasoning: f.reasoning },
      ctx,
    );
    if (!created.record) throw new Error(`fixture ${f.domain}: ${created.reason}`);
    f.signals.forEach((s, i) => {
      const result = repo.createSignal(
        {
          accountId: created.record!.id,
          signalType: s.type,
          description: `Fixture ${s.type.replace(/_/g, " ")} event`,
          sourceUrl: `https://${s.host ?? f.domain}/news/${i + 1}`,
          signalDate: daysAgo(now, s.age),
          evidenceKind: s.evidence ?? "first_hand",
        },
        ctx,
      );
      if (!result.record) throw new Error(`fixture signal for ${f.domain}: ${result.reason}`);
    });
    return created.record.id;
  });
  for (const value of extraSuppression) repo.addSuppression({ type: "domain", value, reason: "fixture suppression", addedBy: actor }, ctx);
  return ids;
}
