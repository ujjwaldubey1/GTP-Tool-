import type { Repository } from "../db";
import { SANDBOX_FIXTURES } from "../drafting/fixtures";

/** Fictional accounts for `monday:run --dry-run`: four eligible, one suppressed, one disqualified. */
export function seedMondayFixtures(repo: Repository, actor: string, now = new Date()): void {
  const ctx = { actor };
  const date = new Date(now.getTime() - 3 * 86_400_000).toISOString().slice(0, 10);
  const add = (domain: string, name: string, segment: string, person: string, title: string) => {
    const sourceUrl = `https://blog.${domain}/mainnet`;
    const account = repo.createAccount({ name, website: domain, segment, sourceUrl, sourceDate: date }, ctx).record!;
    repo.createSignal({ accountId: account.id, signalType: "launch_or_funding", description: `${name} announced its mainnet launch for the vault protocol`, sourceUrl, signalDate: date, evidenceKind: "first_hand" }, ctx);
    repo.createPerson({ accountId: account.id, name: person, title, email: `${person.split(" ")[0].toLowerCase()}@${domain}`, emailVerificationStatus: "valid", sourceUrl: `https://${domain}/team` }, ctx);
    return account;
  };
  for (const f of SANDBOX_FIXTURES) add(f.domain, f.name, "web3", f.person, f.title);
  add("muted-labs.example", "Muted Labs", "web3", "Eve Fixture", "CTO");
  repo.addSuppression({ type: "domain", value: "muted-labs.example", reason: "fictional opt-out", addedBy: actor }, ctx);
  add("rival-audit.example", "Rival Audit", "audit-firm", "Finn Fixture", "CTO");
}
