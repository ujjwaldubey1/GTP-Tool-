import type { InboundEnrichmentStatus, InboundRoute, NotificationStatus } from "../domain/constants";
import type { FoundSignal } from "../providers/types";

export type InboundEnrichment = {
  companyName: string;
  domain: string;
  segment: string | null;
  sourceUrl: string;
  sourceDate: string | null;
  fitScore: number | null;
  fitSummary: string | null;
  stack: string[];
  signal: FoundSignal | null;
  contact: { name: string; role: string | null } | null;
};

export type InboundLookupResult = {
  enrichment: InboundEnrichment | null;
  raw: unknown;
  parseError?: string;
};

export interface InboundEnrichmentProvider {
  readonly name: string;
  readonly mode: "live" | "dry_run";
  readonly endpoint: string;
  /** Receives only the company domain, never the submitter's email. */
  lookup(domain: string): Promise<InboundLookupResult>;
}

export type InboundOwners = { default: string; security: string; fallback: string };

export type InboundConfig = {
  owners: InboundOwners;
  timeoutMs: number;
  lookupsPerDay: number;
  calComUrl: string | null;
};

export type RoutingContext = {
  email: string;
  domain: string;
  enrichmentStatus: InboundEnrichmentStatus;
  enrichment: InboundEnrichment | null;
  suppressionReason: string | null;
  failureReason: string | null;
  owners?: InboundOwners;
  defaultOwner?: string | null;
};

export type RoutingDecision = {
  route: InboundRoute;
  owner: string;
  fallbackReason: string | null;
  segmentId: string | null;
  segmentLabel: string | null;
  offer: string | null;
};

export type FiveLineBrief = {
  who: string;
  company: string;
  whyNow: string;
  stack: string;
  next: string;
  text: string;
};

export type InboundNotification = {
  leadId: number;
  owner: string;
  route: InboundRoute;
  brief: string;
};

export type NotificationResult = {
  status: NotificationStatus;
  error: string | null;
  payload: string;
};

export interface InboundNotifierProvider {
  readonly name: string;
  notify(message: InboundNotification): Promise<NotificationResult>;
}
