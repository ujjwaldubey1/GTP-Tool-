import type { Repository } from "./db";
import { importAccountsCsv } from "./import/accounts-csv";

export const DEMO_ACTOR = "demo-seed";

const DEMO_CSV = `name,website,segment,source_url,source_date
Demo Ledger Protocol,https://www.ledger-demo.example/docs,web3,https://news.example/ledger-launch,2026-12-10
Demo Agent Studio,agents-demo.example,ai-agents,https://news.example/agent-studio-funding,2026-12-12
Demo Pay Rails,payrails-demo.example,fintech,https://news.example/payrails-hiring,2026-12-14
Demo Cloud Desk,app.clouddesk-demo.example,saas,https://news.example/clouddesk-cto,2026-12-15
Demo Ledger Protocol,ledger-demo.example/,web3,https://news.example/ledger-repost,2026-12-16
Demo Broken Row,not a domain,saas,https://news.example/broken,2026-12-17
Demo Customer Co,customer-demo.example,saas,https://news.example/customer,2026-12-18
`;

export function seedDemo(repo: Repository) {
  const ctx = { actor: DEMO_ACTOR };
  repo.addSuppression(
    { type: "domain", value: "customer-demo.example", reason: "demo: existing customer", addedBy: DEMO_ACTOR },
    ctx,
  );
  const report = importAccountsCsv(repo, DEMO_CSV, { actor: DEMO_ACTOR, fileName: "demo.csv", kind: "demo_seed" });

  const account = repo.getAccountByDomain("ledger-demo.example");
  if (account) {
    const person = repo.createPerson(
      {
        accountId: account.id,
        name: "Demo Founder",
        title: "CTO",
        profileUrl: "https://profiles.example/demo-founder",
        email: "founder@ledger-demo.example",
        emailVerificationStatus: "catch_all",
        sourceUrl: "https://ledger-demo.example/team",
      },
      ctx,
    );
    const signal = repo.createSignal(
      {
        accountId: account.id,
        signalType: "launch",
        description: "Demo: announced an upcoming mainnet launch",
        sourceUrl: "https://news.example/ledger-launch",
        signalDate: "2026-12-10",
      },
      ctx,
    );
    if (person.record && signal.record) {
      repo.createOpportunity(
        { personId: person.record.id, signalId: signal.record.id, sourceUrl: signal.record.sourceUrl },
        ctx,
      );
    }
  }
  return report;
}
