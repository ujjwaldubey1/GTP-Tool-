import { DEFAULT_FINDER_ORDER, HunterEmailFinder, MockEmailFinder, ProspeoEmailFinder } from "./email-finders";
import { MillionVerifierProvider, MockEmailVerifier } from "./email-verifiers";
import type { EmailFinderProvider, EnrichmentCaps, EnrichmentConfig, EnrichmentProviders, FinderName } from "./enrichment-types";
import { loadProviderConfig } from "./config";
import { createExaClient } from "./exa";
import { ExaPeopleProvider, MockPeopleProvider } from "./exa-people";

export const DEFAULT_ENRICHMENT_CAPS: EnrichmentCaps = { maxEnrichmentsPerRun: 10, maxPeoplePerAccount: 3, minSignalScore: 60 };
export const ENRICHMENT_CEILINGS = { maxEnrichmentsPerRun: 50, maxPeoplePerAccount: 10 };

function readInt(raw: string | undefined, fallback: number, min: number, max: number): number {
  const value = raw?.trim();
  if (!value || !/^\d+$/.test(value)) return fallback;
  const parsed = Number(value);
  return parsed < min ? fallback : Math.min(parsed, max);
}

export function loadEnrichmentConfig(env: Record<string, string | undefined> = process.env): EnrichmentConfig {
  const order = (env.EMAIL_FINDER_ORDER?.trim() || DEFAULT_FINDER_ORDER.join(","))
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  for (const name of order) {
    if (!DEFAULT_FINDER_ORDER.includes(name as FinderName)) throw new Error(`Unknown email finder "${name}"`);
  }
  const verifier = env.EMAIL_VERIFIER?.trim().toLowerCase() || "millionverifier";
  if (verifier !== "millionverifier") throw new Error(`Unknown email verifier "${verifier}"`);
  return {
    caps: {
      maxEnrichmentsPerRun: readInt(env.MAX_ENRICHMENTS_PER_RUN, DEFAULT_ENRICHMENT_CAPS.maxEnrichmentsPerRun, 1, ENRICHMENT_CEILINGS.maxEnrichmentsPerRun),
      maxPeoplePerAccount: readInt(env.MAX_PEOPLE_PER_ACCOUNT, DEFAULT_ENRICHMENT_CAPS.maxPeoplePerAccount, 1, ENRICHMENT_CEILINGS.maxPeoplePerAccount),
      minSignalScore: readInt(env.MIN_SIGNAL_SCORE_FOR_ENRICHMENT, DEFAULT_ENRICHMENT_CAPS.minSignalScore, 0, 100),
    },
    finderOrder: [...new Set(order)] as FinderName[],
    verifier,
    keys: {
      prospeo: env.PROSPEO_API_KEY?.trim() || null,
      hunter: env.HUNTER_API_KEY?.trim() || null,
      millionverifier: env.MILLIONVERIFIER_API_KEY?.trim() || null,
    },
    timeoutMs: 30_000,
  };
}

export function enrichmentReadiness(config: EnrichmentConfig, exaKey: string | null): { ready: boolean; missing: string[] } {
  const missing: string[] = [];
  if (!exaKey) missing.push("EXA_API_KEY");
  if (!config.finderOrder.some((f) => config.keys[f])) {
    missing.push(config.finderOrder.map((f) => `${f.toUpperCase()}_API_KEY`).join(" or "));
  }
  if (!config.keys.millionverifier) missing.push("MILLIONVERIFIER_API_KEY");
  return { ready: missing.length === 0, missing };
}

export function getEnrichmentProviders(env: Record<string, string | undefined> = process.env): EnrichmentProviders {
  const config = loadEnrichmentConfig(env);
  const exa = loadProviderConfig(env).exa;
  const readiness = enrichmentReadiness(config, exa.apiKey);
  if (!readiness.ready) throw new Error(`Missing ${readiness.missing.join(", ")}`);

  const finders: EmailFinderProvider[] = [];
  for (const name of config.finderOrder) {
    const key = config.keys[name];
    if (!key) continue;
    finders.push(name === "prospeo" ? new ProspeoEmailFinder(key, fetch, config.timeoutMs) : new HunterEmailFinder(key, fetch, config.timeoutMs));
  }
  return {
    people: new ExaPeopleProvider(createExaClient(exa), exa.searchType),
    finders,
    verifier: new MillionVerifierProvider(config.keys.millionverifier!, fetch, config.timeoutMs),
    secrets: [exa.apiKey, ...Object.values(config.keys)].filter((k): k is string => !!k),
    dryRun: false,
  };
}

export const FIXTURE_DOMAIN = "nova-vault.example";

/** Fictional fixture providers for dry runs. */
export function getFixtureEnrichmentProviders(): EnrichmentProviders {
  const checked_at = new Date().toISOString();
  const person = (name: string, title: string) => {
    const slug = name.toLowerCase().replace(/\s+/g, "-");
    return { name, title, profile_url: `https://profiles.example/${slug}`, source_url: `https://${FIXTURE_DOMAIN}/team`, checked_at };
  };
  return {
    people: new MockPeopleProvider([person("Alice Fixture", "CTO"), person("Bob Fixture", "Head of Security"), person("Cara Fixture", "Co-Founder")]),
    finders: [
      new MockEmailFinder("mock-finder-a", {
        "Alice Fixture": `alice@${FIXTURE_DOMAIN}`,
        "Cara Fixture": `hello@${FIXTURE_DOMAIN}`,
      }),
      new MockEmailFinder("mock-finder-b", { "Bob Fixture": `bob@${FIXTURE_DOMAIN}` }),
    ],
    verifier: new MockEmailVerifier({ [`alice@${FIXTURE_DOMAIN}`]: "valid", [`bob@${FIXTURE_DOMAIN}`]: "catch_all" }),
    secrets: [],
    dryRun: true,
  };
}
