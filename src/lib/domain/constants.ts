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

export const QUALIFICATION_STATUSES = ["shortlisted", "hold", "disqualified", "suppressed"] as const;
export type QualificationStatus = (typeof QUALIFICATION_STATUSES)[number];

export const DRAFT_STATUSES = ["pending_review", "approved", "rejected", "sent", "dropped"] as const;
export type DraftStatus = (typeof DRAFT_STATUSES)[number];

/** Hard ceilings for draft bodies. voice.md may lower them but never raise them. */
export const DRAFT_LIMITS = {
  maxWords: 54,
  maxSentences: 3,
  subjectMaxWords: 10,
  defaultMaxPerRun: 10,
  maxPerRunCeiling: 50,
} as const;

export const APPROVAL_DECISIONS = ["approved", "rejected"] as const;
export type ApprovalDecision = (typeof APPROVAL_DECISIONS)[number];

export const SEND_MODES = ["dry_run", "live"] as const;
export type SendMode = (typeof SEND_MODES)[number];

export const SEND_STATUSES = ["sent", "dry_run_logged", "failed"] as const;
export type SendStatus = (typeof SEND_STATUSES)[number];

export const REPLY_OUTCOMES = ["positive_meeting", "interested", "neutral", "not_interested", "opt_out", "hard_bounce"] as const;
export type ReplyOutcome = (typeof REPLY_OUTCOMES)[number];

export const UNSUBSCRIBE_LINE = "Reply 'stop' anytime and I won't follow up.";

export const SEND_LIMITS = {
  defaultMaxPerDay: 20,
  maxPerDayCeiling: 100,
} as const;

/** Names that do not identify a human approver. */
export const NON_HUMAN_APPROVERS = ["operator", "cli", "system", "agent", "auto", "unknown", "admin", "bot", "ai"] as const;

export const INBOUND_STATUSES = ["received", "enriched", "routed", "fallback_human", "duplicate"] as const;
export type InboundStatus = (typeof INBOUND_STATUSES)[number];

export const INBOUND_ENRICHMENT_STATUSES = ["pending", "success", "failed", "timeout", "skipped_personal_email", "skipped_suppressed", "dry_run"] as const;
export type InboundEnrichmentStatus = (typeof INBOUND_ENRICHMENT_STATUSES)[number];

export const INBOUND_ROUTES = ["web3_audit_priority", "security_review", "general_inbound", "fallback_human"] as const;
export type InboundRoute = (typeof INBOUND_ROUTES)[number];

export const NOTIFICATION_STATUSES = ["dry_run", "sent", "failed"] as const;
export type NotificationStatus = (typeof NOTIFICATION_STATUSES)[number];

export const INBOUND_LIMITS = {
  dedupeWindowMs: 5 * 60_000,
  defaultTimeoutMs: 8_000,
  maxTimeoutMs: 30_000,
  defaultLookupsPerDay: 25,
  maxLookupsPerDay: 100,
  highFitScore: 70,
} as const;

export const WEBHOOK_PROVIDERS = ["exa_monitor"] as const;
export const WEBHOOK_STATUSES = ["processed", "duplicate", "rejected", "invalid_signature"] as const;
export type WebhookStatus = (typeof WEBHOOK_STATUSES)[number];

export const PRODUCTION_LIMITS = {
  defaultMondayEnrichments: 10,
  maxMondayEnrichments: 50,
  defaultMondayDrafts: 10,
  maxMondayDrafts: 50,
  webhookMaxBytes: 1_000_000,
  webhookMaxItems: 50,
  signatureToleranceSeconds: 300,
  invalidDeliveriesPerDay: 100,
} as const;

export const RUN_KINDS = ["csv_import", "demo_seed", "discovery", "enrichment", "qualification", "drafting", "sending", "inbound", "webhook", "monday"] as const;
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
  "brain",
  "draft",
  "approval",
  "send",
  "reply",
  "inbound",
  "webhook",
  "metrics",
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

export const PROVIDER_OPERATIONS = ["discover_accounts", "find_signals", "inbound_lookup", "monitor_webhook"] as const;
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
