import { DEFAULT_FINDER_ORDER, HunterEmailFinder, MockEmailFinder, ProspeoEmailFinder, HUNTER_TIMEOUT_MS } from "./email-finders";
import {
  DEFAULT_ZEROBOUNCE_BASE_URL,
  HunterEmailVerifier,
  MillionVerifierProvider,
  MockEmailVerifier,
  ZeroBounceEmailVerifier,
} from "./email-verifiers";
import type { EmailFinderProvider, EnrichmentCaps, EnrichmentConfig, EnrichmentProviders, FinderName, VerifierName } from "./enrichment-types";
import { loadProviderConfig } from "./config";
import { createExaClient } from "./exa";
import { ExaPeopleProvider, MockPeopleProvider } from "./exa-people";
import { FallbackPeopleProvider, HunterDomainSearchPeopleProvider } from "./hunter-people";
import type { PeopleDiscoveryProvider } from "./enrichment-types";
import { resolveProviderEnv } from "../security/runtime-env";

export const DEFAULT_ENRICHMENT_CAPS: EnrichmentCaps = { maxEnrichmentsPerRun: 10, maxPeoplePerAccount: 3, minSignalScore: 60 };
export const ENRICHMENT_CEILINGS = { maxEnrichmentsPerRun: 50, maxPeoplePerAccount: 10 };

const VERIFIERS: VerifierName[] = ["zerobounce", "hunter", "millionverifier"];

function readInt(raw: string | undefined, fallback: number, min: number, max: number): number {
  const value = raw?.trim();
  if (!value || !/^\d+$/.test(value)) return fallback;
  const parsed = Number(value);
  return parsed < min ? fallback : Math.min(parsed, max);
}

export function loadEnrichmentConfig(env: Record<string, string | undefined> = process.env): EnrichmentConfig {
  env = env === process.env && !process.env.VITEST ? resolveProviderEnv(env) : env;
  const order = (env.EMAIL_FINDER_ORDER?.trim() || DEFAULT_FINDER_ORDER.join(","))
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  for (const name of order) {
    if (!DEFAULT_FINDER_ORDER.includes(name as FinderName)) throw new Error(`Unknown email finder "${name}"`);
  }
  const rawVerifier = env.EMAIL_VERIFIER?.trim().toLowerCase() || "auto";
  if (rawVerifier !== "auto" && !VERIFIERS.includes(rawVerifier as VerifierName)) {
    throw new Error(`Unknown email verifier "${rawVerifier}"`);
  }
  return {
    caps: {
      maxEnrichmentsPerRun: readInt(env.MAX_ENRICHMENTS_PER_RUN, DEFAULT_ENRICHMENT_CAPS.maxEnrichmentsPerRun, 1, ENRICHMENT_CEILINGS.maxEnrichmentsPerRun),
      maxPeoplePerAccount: readInt(env.MAX_PEOPLE_PER_ACCOUNT, DEFAULT_ENRICHMENT_CAPS.maxPeoplePerAccount, 1, ENRICHMENT_CEILINGS.maxPeoplePerAccount),
      minSignalScore: readInt(env.MIN_SIGNAL_SCORE_FOR_ENRICHMENT, DEFAULT_ENRICHMENT_CAPS.minSignalScore, 0, 100),
    },
    finderOrder: [...new Set(order)] as FinderName[],
    verifier: rawVerifier as EnrichmentConfig["verifier"],
    keys: {
      prospeo: env.PROSPEO_API_KEY?.trim() || null,
      hunter: env.HUNTER_API_KEY?.trim() || null,
      millionverifier: env.MILLIONVERIFIER_API_KEY?.trim() || null,
      zerobounce: env.ZEROBOUNCE_API_KEY?.trim() || null,
    },
    zerobounceBaseUrl: env.ZEROBOUNCE_BASE_URL?.trim() || DEFAULT_ZEROBOUNCE_BASE_URL,
    timeoutMs: 30_000,
  };
}

export function selectVerifierName(config: EnrichmentConfig): VerifierName | null {
  if (config.verifier !== "auto") {
    if (config.verifier === "zerobounce") return config.keys.zerobounce ? "zerobounce" : null;
    if (config.verifier === "hunter") return config.keys.hunter ? "hunter" : null;
    return config.keys.millionverifier ? "millionverifier" : null;
  }
  if (config.keys.zerobounce) return "zerobounce";
  if (config.keys.hunter) return "hunter";
  if (config.keys.millionverifier) return "millionverifier";
  return null;
}

export function enrichmentReadiness(config: EnrichmentConfig, exaKey: string | null): { ready: boolean; missing: string[] } {
  const missing: string[] = [];
  if (!exaKey && !config.keys.hunter) missing.push("EXA_API_KEY");
  if (!config.finderOrder.some((f) => config.keys[f])) {
    missing.push(config.finderOrder.map((f) => `${f.toUpperCase()}_API_KEY`).join(" or "));
  }
  if (!selectVerifierName(config)) missing.push("MILLIONVERIFIER_API_KEY");
  return { ready: missing.length === 0, missing };
}

function peopleProvider(exaKey: string | null, hunterKey: string | null, searchType: "deep" | "deep-reasoning"): PeopleDiscoveryProvider {
  const hunter = hunterKey ? new HunterDomainSearchPeopleProvider(hunterKey, fetch, HUNTER_TIMEOUT_MS) : null;
  if (exaKey) {
    const exa = loadProviderConfig({ EXA_API_KEY: exaKey }).exa;
    return new FallbackPeopleProvider(new ExaPeopleProvider(createExaClient({ ...exa, apiKey: exaKey, searchType }), searchType), hunter);
  }
  if (hunter) return hunter;
  throw new Error("Missing EXA_API_KEY or HUNTER_API_KEY");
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
    finders.push(name === "prospeo" ? new ProspeoEmailFinder(key, fetch, config.timeoutMs) : new HunterEmailFinder(key, fetch, HUNTER_TIMEOUT_MS));
  }

  const verifierName = selectVerifierName(config)!;
  const verifier =
    verifierName === "zerobounce"
      ? new ZeroBounceEmailVerifier(config.keys.zerobounce!, fetch, HUNTER_TIMEOUT_MS, config.zerobounceBaseUrl)
      : verifierName === "hunter"
        ? new HunterEmailVerifier(config.keys.hunter!, fetch, HUNTER_TIMEOUT_MS)
        : new MillionVerifierProvider(config.keys.millionverifier!, fetch, config.timeoutMs);

  return {
    people: peopleProvider(exa.apiKey, config.keys.hunter, exa.searchType),
    finders,
    verifier,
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
