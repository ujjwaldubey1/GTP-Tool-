import type { Account, Repository, Signal } from "../db";
import type { EvidenceKind, ProviderOperation, SignalType } from "../domain/constants";

export type ProviderName = "exa";

export type ProviderCaps = {
  maxCallsPerRun: number;
  maxAccountsPerDiscovery: number;
};

export type ProviderConfig = {
  provider: ProviderName;
  caps: ProviderCaps;
  exa: { apiKey: string | null; searchType: "deep" | "deep-reasoning"; timeoutMs: number };
};

/** Tracks spend for one run. Every outbound provider call must take from it first. */
export interface CallBudget {
  readonly limit: number;
  readonly used: number;
  readonly remaining: number;
  tryTake(): boolean;
}

export type RunOptions = {
  repo: Repository;
  runId: number;
  actor: string;
  budget: CallBudget;
  caps: ProviderCaps;
  now?: Date;
  forceRefresh?: boolean;
};

export type DiscoveryOptions = RunOptions & {
  /** Look up one specific company domain instead of running a categorical search. */
  targetDomain?: string;
  /** Stop after the first usable account. */
  firstOnly?: boolean;
};

export type SignalOptions = RunOptions;

export type AccountRef = Pick<Account, "id" | "domain" | "name">;

/** A candidate as returned by any provider, before our rules are applied. */
export type DiscoveredAccount = {
  name: string;
  website: string;
  segment: string | null;
  sourceUrl: string | null;
  sourceDate: string | null;
  icpFitScore: number | null;
  icpFitReasoning: string | null;
};

export type FoundSignal = {
  signalType: string;
  description: string;
  sourceUrl: string | null;
  signalDate: string | null;
  evidenceKind: EvidenceKind;
};

export type ValidSignal = {
  signalType: SignalType;
  description: string;
  sourceUrl: string;
  signalDate: string;
  evidenceKind: EvidenceKind;
};

export type ProviderRequest = {
  operation: ProviderOperation;
  endpoint: string;
  queryOrDomain: string;
  summary: Record<string, unknown>;
  send: () => Promise<unknown>;
};

export type ItemOutcome = "created" | "duplicate" | "suppressed" | "rejected";

export type ItemReport<T> = {
  outcome: ItemOutcome;
  reason: string;
  label: string;
  sourceUrl: string | null;
  date: string | null;
  record: T | null;
};

export type OperationStatus = "ok" | "suppressed" | "rejected" | "cap_reached" | "failed";

export type OperationReport<T> = {
  status: OperationStatus;
  reason: string;
  rawLogId: number | null;
  items: ItemReport<T>[];
};

export type DiscoveryReport = OperationReport<Account>;
export type SignalReport = OperationReport<Signal>;

export interface DiscoveryProvider {
  readonly name: string;
  discoverAccounts(query: string, options: DiscoveryOptions): Promise<DiscoveryReport>;
}

export interface SignalProvider {
  readonly name: string;
  findSignals(account: AccountRef, options: SignalOptions): Promise<SignalReport>;
}

export type Providers = {
  discovery: DiscoveryProvider;
  signals: SignalProvider;
};
