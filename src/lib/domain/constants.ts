export const ACCOUNT_STATUSES = ["new", "qualified", "held", "disqualified"] as const;
export type AccountStatus = (typeof ACCOUNT_STATUSES)[number];

export const EMAIL_VERIFICATION_STATUSES = [
  "valid",
  "catch_all",
  "invalid",
  "unknown",
  "unchecked",
] as const;
export type EmailVerificationStatus = (typeof EMAIL_VERIFICATION_STATUSES)[number];

export const SUPPRESSION_TYPES = ["domain", "email"] as const;
export type SuppressionType = (typeof SUPPRESSION_TYPES)[number];

export const OPPORTUNITY_STATUSES = ["queued", "held"] as const;
export type OpportunityStatus = (typeof OPPORTUNITY_STATUSES)[number];

export const RUN_KINDS = ["csv_import", "demo_seed", "discovery", "enrichment"] as const;
export type RunKind = (typeof RUN_KINDS)[number];

export const RUN_STATUSES = ["running", "completed", "failed"] as const;
export type RunStatus = (typeof RUN_STATUSES)[number];

export const ENTITY_TYPES = [
  "account",
  "person",
  "signal",
  "opportunity",
  "suppression",
  "run",
  "export",
] as const;
export type EntityType = (typeof ENTITY_TYPES)[number];

export const OUTCOMES = [
  "created",
  "updated",
  "duplicate",
  "suppressed",
  "rejected",
  "held",
  "failed",
  "started",
  "completed",
] as const;
export type Outcome = (typeof OUTCOMES)[number];

export const PROVIDER_OPERATIONS = ["discover_accounts", "find_signals"] as const;
export type ProviderOperation = (typeof PROVIDER_OPERATIONS)[number];

export const SIGNAL_TYPES = [
  "contract_deployment",
  "launch_or_funding",
  "security_hiring",
  "category_incident",
  "leadership_post",
  "new_security_leader",
] as const;
export type SignalType = (typeof SIGNAL_TYPES)[number];

export const EVIDENCE_KINDS = ["first_hand", "reported", "inferred"] as const;
export type EvidenceKind = (typeof EVIDENCE_KINDS)[number];

export const ENRICHMENT_STAGES = ["people_discovery", "email_finder", "email_verifier"] as const;
export type EnrichmentStage = (typeof ENRICHMENT_STAGES)[number];

export const ATTEMPT_STATUSES = ["hit", "miss", "skipped", "error", "cap_reached"] as const;
export type AttemptStatus = (typeof ATTEMPT_STATUSES)[number];

export const CSV_COLUMNS = ["name", "website", "segment", "source_url", "source_date"] as const;

export const LIMITS = {
  csvMaxBytes: 1_000_000,
  csvMaxRows: 1_000,
  nameMax: 200,
  segmentMax: 100,
  descriptionMax: 2_000,
  reasonMax: 500,
  actorMax: 100,
  urlMax: 2_048,
  signalTypeMax: 64,
  timelineMax: 500,
} as const;

export const NO_LINK_NO_SIGNAL = "no link, no signal";
