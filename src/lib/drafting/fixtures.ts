import type { Account, Repository } from "../db";

export const DRAFT_FIXTURE_DOMAIN = "nova-vault.example";

/** Fictional shortlisted account used by `draft:one --dry-run`. */
export function seedDraftFixture(repo: Repository, actor: string, fixture = { domain: DRAFT_FIXTURE_DOMAIN, name: "Nova Vault", person: "Alice Fixture", title: "CTO" }): Account {
  const ctx = { actor };
  const { domain, name, person, title } = fixture;
  const sourceUrl = `https://blog.${domain}/mainnet`;
  const account = repo.createAccount({ name, website: domain, segment: "saas", sourceUrl, sourceDate: "2026-12-22" }, ctx).record;
  if (!account) throw new Error(`could not seed ${domain}`);
  repo.createSignal(
    { accountId: account.id, signalType: "launch_or_funding", description: `${name} announced its mainnet launch for the vault protocol`, sourceUrl, signalDate: "2026-12-22", evidenceKind: "first_hand" },
    ctx,
  );
  repo.createPerson(
    { accountId: account.id, name: person, title, email: `${person.split(" ")[0].toLowerCase()}@${domain}`, emailVerificationStatus: "valid", sourceUrl: `https://${domain}/team` },
    ctx,
  );
  return repo.recordQualification({ accountId: account.id, status: "shortlisted", score: 90, reasons: ["fictional dry-run fixture"] }, ctx).record!;
}

export const SANDBOX_FIXTURES = [
  { domain: DRAFT_FIXTURE_DOMAIN, name: "Nova Vault", person: "Alice Fixture", title: "CTO" },
  { domain: "orbit-ledger.example", name: "Orbit Ledger", person: "Ben Fixture", title: "Co-Founder" },
  { domain: "quartz-chain.example", name: "Quartz Chain", person: "Cleo Fixture", title: "Head of Security" },
  { domain: "tide-protocol.example", name: "Tide Protocol", person: "Dev Fixture", title: "VP Engineering" },
];
