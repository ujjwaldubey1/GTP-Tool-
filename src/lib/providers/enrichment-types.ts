import type { AccountRef } from "./types";

export type DiscoveredPerson = {
  name: string;
  title: string | null;
  profile_url: string | null;
  source_url: string | null;
  checked_at: string;
};

export type PeopleDiscoveryResult = { people: DiscoveredPerson[]; raw: unknown };

export interface PeopleDiscoveryProvider {
  readonly name: string;
  findPeople(account: AccountRef, options: { maxPeople: number }): Promise<PeopleDiscoveryResult>;
}

export type FinderPerson = { name: string; title: string | null; profileUrl: string | null };

export type EmailFinderResult = {
  email: string | null;
  raw: unknown;
  /** The provider reports that this person opted out of data processing. */
  optedOut?: boolean;
};

export interface EmailFinderProvider {
  readonly name: string;
  findEmail(person: FinderPerson, domain: string): Promise<EmailFinderResult>;
}

export type VerificationVerdict = "valid" | "catch_all" | "invalid" | "unknown";

export type EmailVerifierResult = { status: VerificationVerdict; raw: unknown };

export interface EmailVerifierProvider {
  readonly name: string;
  verifyEmail(email: string): Promise<EmailVerifierResult>;
}

export type EnrichmentProviders = {
  people: PeopleDiscoveryProvider;
  finders: EmailFinderProvider[];
  verifier: EmailVerifierProvider;
  secrets: string[];
  dryRun: boolean;
};

export type EnrichmentCaps = {
  maxEnrichmentsPerRun: number;
  maxPeoplePerAccount: number;
  minSignalScore: number;
};

export type FinderName = "prospeo" | "hunter";
export type VerifierName = "zerobounce" | "hunter" | "millionverifier";

export type EnrichmentConfig = {
  caps: EnrichmentCaps;
  finderOrder: FinderName[];
  verifier: VerifierName | "auto";
  keys: { prospeo: string | null; hunter: string | null; millionverifier: string | null; zerobounce: string | null };
  zerobounceBaseUrl: string;
  timeoutMs: number;
};

export class ProviderError extends Error {
  constructor(
    message: string,
    readonly raw: unknown = null,
  ) {
    super(message);
    this.name = "ProviderError";
  }
}
