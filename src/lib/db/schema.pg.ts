import { sql, type SQL } from "drizzle-orm";
import {
  boolean,
  check,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  serial,
  text,
  timestamp,
  uniqueIndex,
  type AnyPgColumn,
} from "drizzle-orm/pg-core";
import type { ResearchBrief, ValidatorCheck } from "../drafting/types";
import {
  ACCOUNT_STATUSES,
  APPROVAL_DECISIONS,
  ATTEMPT_STATUSES,
  CRM_SYNC_ENTITY_TYPES,
  CRM_SYNC_PROVIDERS,
  CRM_SYNC_STATUSES,
  CTA_STYLES,
  DNS_CHECK_STATUSES,
  DOMAIN_HEALTH_STATUSES,
  DRAFT_LIMITS,
  DRAFT_STATUSES,
  EMAIL_VERIFICATION_STATUSES,
  ENRICHMENT_STAGES,
  ENTITY_TYPES,
  EVIDENCE_KINDS,
  INBOUND_ENRICHMENT_STATUSES,
  INBOUND_ROUTES,
  INBOUND_STATUSES,
  NON_HUMAN_APPROVERS,
  NOTIFICATION_STATUSES,
  OPPORTUNITY_STATUSES,
  OUTCOMES,
  PROVIDER_OPERATIONS,
  QUALIFICATION_STATUSES,
  REPLY_OUTCOMES,
  RUN_KINDS,
  RUN_STATUSES,
  SENDER_INBOX_STATUSES,
  SENDER_PROVIDER_KINDS,
  SEND_MODES,
  SEND_STATUSES,
  SEQUENCE_STATUSES,
  SEQUENCE_STEP_STATUSES,
  STYLE_PRESETS,
  SUPPRESSION_TYPES,
  UNSUBSCRIBE_LINE,
  VOICE_EXAMPLE_KINDS,
  WEBHOOK_PROVIDERS,
  WEBHOOK_STATUSES,
  PLAN_TIERS,
  PLAN_STATUSES,
  WORKSPACE_ROLES,
} from "../domain/constants";
import { API_USAGE_OUTCOMES, BRAIN_DOCUMENT_FILENAMES, CACHE_KINDS } from "./schema";

const tstz = (name: string) => timestamp(name, { withTimezone: true, mode: "string" });

function oneOf(column: AnyPgColumn, values: readonly string[]): SQL {
  return sql`${column} IN (${sql.raw(values.map((v) => `'${v}'`).join(", "))})`;
}

function httpUrl(column: AnyPgColumn): SQL {
  return sql`(${column} LIKE 'http://_%' OR ${column} LIKE 'https://_%')`;
}

function isoDate(column: AnyPgColumn): SQL {
  return sql`${column} ~ '^[0-9]{4}-[0-1][0-9]-[0-3][0-9]$'`;
}

function nonBlank(column: AnyPgColumn): SQL {
  return sql`length(trim(${column})) > 0`;
}

export const workspaces = pgTable(
  "workspaces",
  {
    id: text("id").primaryKey(),
    slug: text("slug").notNull(),
    name: text("name").notNull(),
    productName: text("product_name").notNull(),
    productUrl: text("product_url"),
    tagline: text("tagline"),
    doNotPitch: jsonb("do_not_pitch_json").$type<string[]>().notNull().default([]),
    defaultOwner: text("default_owner"),
    onboardingCompleted: boolean("onboarding_completed").notNull().default(false),
    createdAt: tstz("created_at").notNull(),
    updatedAt: tstz("updated_at").notNull(),
  },
  (t) => [
    uniqueIndex("workspaces_slug_unique").on(t.slug),
    check("workspaces_id_slug", sql`${t.id} = ${t.slug}`),
    check("workspaces_name_present", nonBlank(t.name)),
    check("workspaces_product_name_present", nonBlank(t.productName)),
  ],
);

export const workspaceState = pgTable(
  "workspace_state",
  {
    id: text("id").primaryKey(),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "restrict" }),
  },
  (t) => [index("workspace_state_workspace_idx").on(t.workspaceId)],
);

const workspaceIdColumn = () =>
  text("workspace_id")
    .notNull()
    .default("default")
    .references(() => workspaces.id, { onDelete: "restrict" });

export const accounts = pgTable(
  "accounts",
  {
    id: serial("id").primaryKey(),
    workspaceId: workspaceIdColumn(),
    domain: text("domain").notNull(),
    name: text("name").notNull(),
    segment: text("segment"),
    status: text("status", { enum: ACCOUNT_STATUSES }).notNull().default("new"),
    sourceUrl: text("source_url").notNull(),
    sourceDate: text("source_date").notNull(),
    checkedAt: tstz("checked_at").notNull(),
    createdAt: tstz("created_at").notNull(),
    updatedAt: tstz("updated_at").notNull(),
    icpFitScore: integer("icp_fit_score"),
    icpFitReasoning: text("icp_fit_reasoning"),
    rawLogId: integer("raw_log_id").references((): AnyPgColumn => providerRawLogs.id, { onDelete: "restrict" }),
    qualificationStatus: text("qualification_status", { enum: QUALIFICATION_STATUSES }),
    qualificationScore: integer("qualification_score"),
    qualificationReasons: jsonb("qualification_reasons_json").$type<string[]>(),
    qualifiedAt: tstz("qualified_at"),
  },
  (t) => [
    uniqueIndex("accounts_workspace_domain_unique").on(t.workspaceId, t.domain),
    index("accounts_workspace_idx").on(t.workspaceId),
    index("accounts_raw_log_idx").on(t.rawLogId),
    index("accounts_qualification_idx").on(t.workspaceId, t.qualificationStatus, t.qualificationScore),
    check("accounts_domain_normalized", sql`${t.domain} = lower(${t.domain}) AND ${t.domain} LIKE '_%._%' AND ${t.domain} NOT LIKE 'www.%'`),
    check("accounts_name_present", nonBlank(t.name)),
    check("accounts_status_valid", oneOf(t.status, ACCOUNT_STATUSES)),
    check("accounts_source_url_valid", httpUrl(t.sourceUrl)),
    check("accounts_source_date_valid", isoDate(t.sourceDate)),
  ],
);

export const people = pgTable(
  "people",
  {
    id: serial("id").primaryKey(),
    workspaceId: workspaceIdColumn(),
    personKey: text("person_key").notNull(),
    accountId: integer("account_id")
      .notNull()
      .references(() => accounts.id, { onDelete: "restrict" }),
    name: text("name").notNull(),
    title: text("title"),
    profileUrl: text("profile_url"),
    email: text("email"),
    emailVerificationStatus: text("email_verification_status", { enum: EMAIL_VERIFICATION_STATUSES }).notNull().default("unchecked"),
    verifiedAt: tstz("verified_at"),
    sourceUrl: text("source_url").notNull(),
    checkedAt: tstz("checked_at").notNull(),
    emailSource: text("email_source"),
    emailFoundAt: tstz("email_found_at"),
    droppedEmail: text("dropped_email"),
    droppedAt: tstz("dropped_at"),
  },
  (t) => [
    uniqueIndex("people_workspace_person_key_unique").on(t.workspaceId, t.personKey),
    uniqueIndex("people_account_profile_unique").on(t.accountId, t.profileUrl),
    uniqueIndex("people_account_name_unique").on(t.accountId, sql`lower(trim(${t.name}))`),
    uniqueIndex("people_workspace_email_unique").on(t.workspaceId, t.email),
    uniqueIndex("people_workspace_profile_url_unique").on(t.workspaceId, t.profileUrl),
    index("people_account_idx").on(t.accountId),
    index("people_workspace_idx").on(t.workspaceId),
    check("people_key_present", nonBlank(t.personKey)),
    check("people_name_present", nonBlank(t.name)),
    check("people_profile_url_valid", sql`${t.profileUrl} IS NULL OR ${httpUrl(t.profileUrl)}`),
    check("people_email_normalized", sql`${t.email} IS NULL OR (${t.email} = lower(${t.email}) AND ${t.email} LIKE '_%@_%._%')`),
    check("people_verification_valid", oneOf(t.emailVerificationStatus, EMAIL_VERIFICATION_STATUSES)),
    check("people_source_url_valid", httpUrl(t.sourceUrl)),
  ],
);

export const signals = pgTable(
  "signals",
  {
    id: serial("id").primaryKey(),
    workspaceId: workspaceIdColumn(),
    signalKey: text("signal_key").notNull(),
    accountId: integer("account_id")
      .notNull()
      .references(() => accounts.id, { onDelete: "restrict" }),
    signalType: text("signal_type").notNull(),
    description: text("description").notNull(),
    sourceUrl: text("source_url").notNull(),
    signalDate: text("signal_date").notNull(),
    checkedAt: tstz("checked_at").notNull(),
    evidenceKind: text("evidence_kind", { enum: EVIDENCE_KINDS }),
    fitScore: integer("fit_score"),
    timingScore: integer("timing_score"),
    strengthScore: integer("strength_score"),
    sourceScore: integer("source_score"),
    totalScore: integer("total_score"),
    whyNow: text("why_now"),
    rawLogId: integer("raw_log_id").references((): AnyPgColumn => providerRawLogs.id, { onDelete: "restrict" }),
  },
  (t) => [
    uniqueIndex("signals_workspace_signal_key_unique").on(t.workspaceId, t.signalKey),
    uniqueIndex("signals_dedupe_unique").on(t.accountId, t.sourceUrl, t.signalType),
    index("signals_workspace_idx").on(t.workspaceId),
    index("signals_account_idx").on(t.accountId),
    index("signals_raw_log_idx").on(t.rawLogId),
    check("signals_key_present", nonBlank(t.signalKey)),
    check("signals_type_present", nonBlank(t.signalType)),
    check("signals_description_present", nonBlank(t.description)),
    check("signals_source_url_valid", sql`${t.sourceUrl} ~ '^https?://'`),
    check("signals_signal_date_valid", isoDate(t.signalDate)),
  ],
);

export const outreachOpportunities = pgTable(
  "outreach_opportunities",
  {
    id: serial("id").primaryKey(),
    workspaceId: workspaceIdColumn(),
    personId: integer("person_id")
      .notNull()
      .references(() => people.id, { onDelete: "restrict" }),
    signalId: integer("signal_id")
      .notNull()
      .references(() => signals.id, { onDelete: "restrict" }),
    sourceUrl: text("source_url").notNull(),
    status: text("status", { enum: OPPORTUNITY_STATUSES }).notNull().default("held"),
    createdAt: tstz("created_at").notNull(),
  },
  (t) => [
    uniqueIndex("outreach_opportunities_dedupe_unique").on(t.personId, t.signalId, t.sourceUrl),
    index("outreach_opportunities_workspace_idx").on(t.workspaceId),
    index("outreach_opportunities_person_idx").on(t.personId),
    index("outreach_opportunities_signal_idx").on(t.signalId),
    check("outreach_opportunities_source_url_valid", httpUrl(t.sourceUrl)),
    check("outreach_opportunities_status_valid", oneOf(t.status, OPPORTUNITY_STATUSES)),
  ],
);

export const suppression = pgTable(
  "suppression",
  {
    id: serial("id").primaryKey(),
    workspaceId: workspaceIdColumn(),
    type: text("type", { enum: SUPPRESSION_TYPES }).notNull(),
    value: text("value").notNull(),
    reason: text("reason").notNull(),
    addedBy: text("added_by").notNull(),
    createdAt: tstz("created_at").notNull(),
  },
  (t) => [
    uniqueIndex("suppression_workspace_type_value_unique").on(t.workspaceId, t.type, t.value),
    index("suppression_workspace_idx").on(t.workspaceId),
    check("suppression_type_valid", oneOf(t.type, SUPPRESSION_TYPES)),
    check("suppression_value_normalized", sql`${nonBlank(t.value)} AND ${t.value} = lower(${t.value})`),
    check("suppression_reason_present", nonBlank(t.reason)),
    check("suppression_added_by_present", nonBlank(t.addedBy)),
  ],
);

export const runs = pgTable(
  "runs",
  {
    id: serial("id").primaryKey(),
    workspaceId: workspaceIdColumn(),
    kind: text("kind", { enum: RUN_KINDS }).notNull(),
    status: text("status", { enum: RUN_STATUSES }).notNull().default("running"),
    startedAt: tstz("started_at").notNull(),
    endedAt: tstz("ended_at"),
    createdCount: integer("created_count").notNull().default(0),
    duplicateCount: integer("duplicate_count").notNull().default(0),
    rejectedCount: integer("rejected_count").notNull().default(0),
    suppressedCount: integer("suppressed_count").notNull().default(0),
  },
  (t) => [
    check("runs_kind_valid", oneOf(t.kind, RUN_KINDS)),
    check("runs_status_valid", oneOf(t.status, RUN_STATUSES)),
    check("runs_counts_non_negative", sql`${t.createdCount} >= 0 AND ${t.duplicateCount} >= 0 AND ${t.rejectedCount} >= 0 AND ${t.suppressedCount} >= 0`),
    index("runs_workspace_idx").on(t.workspaceId),
  ],
);

export const providerRawLogs = pgTable(
  "provider_raw_logs",
  {
    id: serial("id").primaryKey(),
    workspaceId: workspaceIdColumn(),
    runId: integer("run_id")
      .notNull()
      .references(() => runs.id, { onDelete: "restrict" }),
    provider: text("provider").notNull(),
    endpoint: text("endpoint").notNull(),
    operation: text("operation", { enum: PROVIDER_OPERATIONS }).notNull(),
    queryOrDomain: text("query_or_domain").notNull(),
    requestSummary: jsonb("request_summary_json").$type<Record<string, unknown>>().notNull(),
    response: jsonb("response_json").$type<unknown>().notNull(),
    httpStatus: integer("http_status"),
    createdAt: tstz("created_at").notNull(),
  },
  (t) => [
    index("provider_raw_logs_run_idx").on(t.runId),
    index("provider_raw_logs_query_idx").on(t.queryOrDomain),
    index("provider_raw_logs_workspace_idx").on(t.workspaceId),
    check("provider_raw_logs_provider_present", nonBlank(t.provider)),
    check("provider_raw_logs_operation_valid", oneOf(t.operation, PROVIDER_OPERATIONS)),
  ],
);

export const enrichmentAttempts = pgTable(
  "enrichment_attempts",
  {
    id: serial("id").primaryKey(),
    workspaceId: workspaceIdColumn(),
    runId: integer("run_id")
      .notNull()
      .references(() => runs.id, { onDelete: "restrict" }),
    accountId: integer("account_id")
      .notNull()
      .references(() => accounts.id, { onDelete: "restrict" }),
    personId: integer("person_id").references(() => people.id, { onDelete: "restrict" }),
    stage: text("stage", { enum: ENRICHMENT_STAGES }).notNull(),
    providerName: text("provider_name").notNull(),
    status: text("status", { enum: ATTEMPT_STATUSES }).notNull(),
    resultSummary: text("result_summary").notNull(),
    verdict: text("verdict", { enum: EMAIL_VERIFICATION_STATUSES }),
    rawResponse: jsonb("raw_response_json").$type<unknown>(),
    createdAt: tstz("created_at").notNull(),
  },
  (t) => [
    index("enrichment_attempts_person_idx").on(t.personId),
    index("enrichment_attempts_account_idx").on(t.accountId),
    index("enrichment_attempts_run_idx").on(t.runId),
    index("enrichment_attempts_workspace_idx").on(t.workspaceId),
    check("enrichment_attempts_stage_valid", oneOf(t.stage, ENRICHMENT_STAGES)),
    check("enrichment_attempts_status_valid", oneOf(t.status, ATTEMPT_STATUSES)),
    check("enrichment_attempts_provider_present", nonBlank(t.providerName)),
  ],
);

export const drafts = pgTable(
  "drafts",
  {
    id: serial("id").primaryKey(),
    workspaceId: workspaceIdColumn(),
    runId: integer("run_id")
      .notNull()
      .references(() => runs.id, { onDelete: "restrict" }),
    opportunityId: integer("opportunity_id").references(() => outreachOpportunities.id, { onDelete: "restrict" }),
    accountId: integer("account_id")
      .notNull()
      .references(() => accounts.id, { onDelete: "restrict" }),
    personId: integer("person_id").references(() => people.id, { onDelete: "restrict" }),
    signalId: integer("signal_id").references(() => signals.id, { onDelete: "restrict" }),
    status: text("status", { enum: DRAFT_STATUSES }).notNull(),
    subject: text("subject"),
    body: text("body"),
    wordCount: integer("word_count"),
    sentenceCount: integer("sentence_count"),
    citedSignalUrl: text("cited_signal_url"),
    citedProofUrl: text("cited_proof_url"),
    researchBrief: jsonb("research_brief_json").$type<ResearchBrief>(),
    validatorChecks: jsonb("validator_checks_json").$type<ValidatorCheck[]>(),
    dropReason: text("drop_reason"),
    providerName: text("provider_name").notNull(),
    modelName: text("model_name").notNull(),
    stylePreset: text("style_preset", { enum: STYLE_PRESETS }).notNull().default("direct_founder"),
    createdAt: tstz("created_at").notNull(),
  },
  (t) => [
    uniqueIndex("drafts_active_opportunity_unique").on(t.opportunityId).where(sql`${t.status} <> 'dropped'`),
    index("drafts_status_idx").on(t.status),
    index("drafts_run_idx").on(t.runId),
    index("drafts_account_idx").on(t.accountId),
    index("drafts_workspace_idx").on(t.workspaceId),
    index("drafts_opportunity_idx").on(t.opportunityId),
    index("drafts_person_idx").on(t.personId),
    index("drafts_signal_idx").on(t.signalId),
    index("drafts_pending_review_idx").on(t.workspaceId, t.createdAt).where(sql`${t.status} = 'pending_review'`),
    check("drafts_status_valid", oneOf(t.status, DRAFT_STATUSES)),
    check("drafts_provider_present", sql`${nonBlank(t.providerName)} AND ${nonBlank(t.modelName)}`),
    check("drafts_style_preset_valid", oneOf(t.stylePreset, STYLE_PRESETS)),
    check("drafts_word_cap", sql`${t.wordCount} IS NULL OR ${t.wordCount} BETWEEN 1 AND ${sql.raw(String(DRAFT_LIMITS.maxWords))}`),
  ],
);

export const approvals = pgTable(
  "approvals",
  {
    id: serial("id").primaryKey(),
    workspaceId: workspaceIdColumn(),
    draftId: integer("draft_id")
      .notNull()
      .references(() => drafts.id, { onDelete: "restrict" }),
    decision: text("decision", { enum: APPROVAL_DECISIONS }).notNull(),
    approverName: text("approver_name").notNull(),
    reason: text("reason"),
    editedSubject: text("edited_subject"),
    editedBody: text("edited_body"),
    decidedAt: tstz("decided_at").notNull(),
  },
  (t) => [
    uniqueIndex("approvals_draft_unique").on(t.draftId),
    index("approvals_workspace_idx").on(t.workspaceId),
    check("approvals_decision_valid", oneOf(t.decision, APPROVAL_DECISIONS)),
    check(
      "approvals_approver_named",
      sql`length(trim(${t.approverName})) >= 2 AND lower(trim(${t.approverName})) NOT IN (${sql.raw(NON_HUMAN_APPROVERS.map((n) => `'${n}'`).join(", "))})`,
    ),
  ],
);

export const senderInboxes = pgTable(
  "sender_inboxes",
  {
    id: serial("id").primaryKey(),
    workspaceId: workspaceIdColumn(),
    email: text("email").notNull(),
    domain: text("domain").notNull(),
    displayName: text("display_name").notNull(),
    providerKind: text("provider_kind", { enum: SENDER_PROVIDER_KINDS }).notNull(),
    status: text("status", { enum: SENDER_INBOX_STATUSES }).notNull(),
    warmupStartedAt: tstz("warmup_started_at"),
    baseDailyCap: integer("base_daily_cap").notNull().default(5),
    rampStepPerDay: integer("ramp_step_per_day").notNull().default(3),
    maxDailyCap: integer("max_daily_cap").notNull().default(20),
    sendsTotal: integer("sends_total").notNull().default(0),
    hardBouncesTotal: integer("hard_bounces_total").notNull().default(0),
    lastSentAt: tstz("last_sent_at"),
    createdAt: tstz("created_at").notNull(),
    updatedAt: tstz("updated_at").notNull(),
  },
  (t) => [
    uniqueIndex("sender_inboxes_workspace_email_unique").on(t.workspaceId, t.email),
    index("sender_inboxes_workspace_status_idx").on(t.workspaceId, t.status),
    check("sender_inboxes_provider_valid", oneOf(t.providerKind, SENDER_PROVIDER_KINDS)),
    check("sender_inboxes_status_valid", oneOf(t.status, SENDER_INBOX_STATUSES)),
  ],
);

export const sequences = pgTable(
  "sequences",
  {
    id: serial("id").primaryKey(),
    workspaceId: workspaceIdColumn(),
    draftId: integer("draft_id")
      .notNull()
      .references(() => drafts.id, { onDelete: "restrict" }),
    accountId: integer("account_id")
      .notNull()
      .references(() => accounts.id, { onDelete: "restrict" }),
    personId: integer("person_id")
      .notNull()
      .references(() => people.id, { onDelete: "restrict" }),
    status: text("status", { enum: SEQUENCE_STATUSES }).notNull(),
    approverName: text("approver_name").notNull(),
    approvedAt: tstz("approved_at").notNull(),
    createdAt: tstz("created_at").notNull(),
    updatedAt: tstz("updated_at").notNull(),
    senderInboxId: integer("sender_inbox_id").references(() => senderInboxes.id, { onDelete: "restrict" }),
  },
  (t) => [
    uniqueIndex("sequences_draft_unique").on(t.draftId),
    index("sequences_workspace_status_idx").on(t.workspaceId, t.status),
    index("sequences_person_idx").on(t.workspaceId, t.personId),
    index("sequences_account_idx").on(t.accountId),
    index("sequences_sender_inbox_idx").on(t.senderInboxId),
    check("sequences_status_valid", oneOf(t.status, SEQUENCE_STATUSES)),
  ],
);

export const sequenceSteps = pgTable(
  "sequence_steps",
  {
    id: serial("id").primaryKey(),
    sequenceId: integer("sequence_id")
      .notNull()
      .references(() => sequences.id, { onDelete: "restrict" }),
    workspaceId: workspaceIdColumn(),
    stepNumber: integer("step_number").notNull(),
    delayDays: integer("delay_days").notNull(),
    subject: text("subject").notNull(),
    body: text("body").notNull(),
    scheduledFor: tstz("scheduled_for").notNull(),
    status: text("status", { enum: SEQUENCE_STEP_STATUSES }).notNull(),
    sendId: integer("send_id").references((): AnyPgColumn => sends.id, { onDelete: "restrict" }),
    sentAt: tstz("sent_at"),
    createdAt: tstz("created_at").notNull(),
  },
  (t) => [
    uniqueIndex("sequence_steps_sequence_number_unique").on(t.sequenceId, t.stepNumber),
    index("sequence_steps_due_idx").on(t.workspaceId, t.status, t.scheduledFor),
    index("sequence_steps_scheduled_idx").on(t.workspaceId, t.scheduledFor).where(sql`${t.status} = 'scheduled'`),
    index("sequence_steps_send_idx").on(t.sendId),
    check("sequence_steps_number_valid", sql`${t.stepNumber} BETWEEN 1 AND 3`),
    check("sequence_steps_status_valid", oneOf(t.status, SEQUENCE_STEP_STATUSES)),
  ],
);

export const sends = pgTable(
  "sends",
  {
    id: serial("id").primaryKey(),
    workspaceId: workspaceIdColumn(),
    draftId: integer("draft_id")
      .notNull()
      .references(() => drafts.id, { onDelete: "restrict" }),
    runId: integer("run_id")
      .notNull()
      .references(() => runs.id, { onDelete: "restrict" }),
    providerName: text("provider_name").notNull(),
    mode: text("mode", { enum: SEND_MODES }).notNull(),
    recipientEmail: text("recipient_email").notNull(),
    subject: text("subject").notNull(),
    finalBody: text("final_body").notNull(),
    providerMessageId: text("provider_message_id"),
    status: text("status", { enum: SEND_STATUSES }).notNull(),
    errorMessage: text("error_message"),
    sentAt: tstz("sent_at").notNull(),
    sequenceStepId: integer("sequence_step_id").references(() => sequenceSteps.id, { onDelete: "restrict" }),
    senderInboxId: integer("sender_inbox_id").references(() => senderInboxes.id, { onDelete: "restrict" }),
  },
  (t) => [
    uniqueIndex("sends_draft_legacy_unique").on(t.draftId).where(sql`${t.sequenceStepId} IS NULL`),
    uniqueIndex("sends_sequence_step_unique").on(t.sequenceStepId).where(sql`${t.sequenceStepId} IS NOT NULL`),
    index("sends_sent_at_idx").on(t.sentAt),
    index("sends_workspace_idx").on(t.workspaceId),
    index("sends_draft_idx").on(t.draftId),
    index("sends_run_idx").on(t.runId),
    index("sends_sender_inbox_idx").on(t.senderInboxId),
    check("sends_mode_valid", oneOf(t.mode, SEND_MODES)),
    check("sends_status_valid", oneOf(t.status, SEND_STATUSES)),
    check("sends_unsubscribe_present", sql`position(${sql.raw(`'${UNSUBSCRIBE_LINE.replace(/'/g, "''")}'`)} in ${t.finalBody}) > 0`),
  ],
);

export const replies = pgTable(
  "replies",
  {
    id: serial("id").primaryKey(),
    workspaceId: workspaceIdColumn(),
    sendId: integer("send_id")
      .notNull()
      .references(() => sends.id, { onDelete: "restrict" }),
    accountId: integer("account_id")
      .notNull()
      .references(() => accounts.id, { onDelete: "restrict" }),
    personId: integer("person_id")
      .notNull()
      .references(() => people.id, { onDelete: "restrict" }),
    outcome: text("outcome", { enum: REPLY_OUTCOMES }).notNull(),
    notes: text("notes"),
    receivedAt: tstz("received_at").notNull(),
    loggedAt: tstz("logged_at").notNull(),
  },
  (t) => [
    index("replies_send_idx").on(t.sendId),
    index("replies_workspace_idx").on(t.workspaceId),
    index("replies_account_idx").on(t.accountId),
    index("replies_person_idx").on(t.personId),
    uniqueIndex("replies_terminal_unique").on(t.sendId, t.outcome).where(sql`${t.outcome} IN ('opt_out', 'hard_bounce')`),
    check("replies_outcome_valid", oneOf(t.outcome, REPLY_OUTCOMES)),
  ],
);

export const inboundLeads = pgTable(
  "inbound_leads",
  {
    id: serial("id").primaryKey(),
    workspaceId: workspaceIdColumn(),
    email: text("email").notNull(),
    domain: text("domain").notNull(),
    accountId: integer("account_id").references(() => accounts.id, { onDelete: "restrict" }),
    status: text("status", { enum: INBOUND_STATUSES }).notNull().default("received"),
    enrichmentStatus: text("enrichment_status", { enum: INBOUND_ENRICHMENT_STATUSES }).notNull().default("pending"),
    enrichmentDurationMs: integer("enrichment_duration_ms"),
    routeBucket: text("route_bucket", { enum: INBOUND_ROUTES }),
    assignedOwner: text("assigned_owner"),
    fallbackReason: text("fallback_reason"),
    suppressionFlag: boolean("suppression_flag").notNull().default(false),
    briefText: text("brief_text"),
    notificationStatus: text("notification_status", { enum: NOTIFICATION_STATUSES }),
    notificationError: text("notification_error"),
    rawEnrichment: jsonb("raw_enrichment_json").$type<unknown>(),
    receivedAt: tstz("received_at").notNull(),
    completedAt: tstz("completed_at"),
  },
  (t) => [
    index("inbound_leads_email_idx").on(t.email, t.receivedAt),
    index("inbound_leads_workspace_idx").on(t.workspaceId),
    index("inbound_leads_account_idx").on(t.accountId),
    check("inbound_leads_status_valid", oneOf(t.status, INBOUND_STATUSES)),
  ],
);

export const webhookDeliveries = pgTable(
  "webhook_deliveries",
  {
    id: serial("id").primaryKey(),
    workspaceId: workspaceIdColumn(),
    deliveryKey: text("delivery_key").notNull(),
    provider: text("provider", { enum: WEBHOOK_PROVIDERS }).notNull().default("exa_monitor"),
    status: text("status", { enum: WEBHOOK_STATUSES }).notNull(),
    itemsReceived: integer("items_received").notNull().default(0),
    signalsCreated: integer("signals_created").notNull().default(0),
    signalsRejected: integer("signals_rejected").notNull().default(0),
    receivedAt: tstz("received_at").notNull(),
  },
  (t) => [uniqueIndex("webhook_deliveries_key_unique").on(t.deliveryKey), index("webhook_deliveries_workspace_idx").on(t.workspaceId)],
);

export const weeklyMetrics = pgTable(
  "weekly_metrics",
  {
    id: serial("id").primaryKey(),
    workspaceId: workspaceIdColumn(),
    weekStart: text("week_start").notNull(),
    rowsKept: integer("rows_kept").notNull(),
    draftsQueued: integer("drafts_queued").notNull(),
    sendsCount: integer("sends_count").notNull(),
    hardBouncesCount: integer("hard_bounces_count").notNull(),
    bounceRate: numeric("bounce_rate", { precision: 6, scale: 4 }).notNull(),
    repliesCount: integer("replies_count").notNull(),
    optOutsCount: integer("opt_outs_count").notNull(),
    meetingsCount: integer("meetings_count").notNull(),
    inboundCount: integer("inbound_count").notNull(),
    inboundMedianMs: integer("inbound_median_ms"),
    computedAt: tstz("computed_at").notNull(),
  },
  (t) => [uniqueIndex("weekly_metrics_workspace_week_unique").on(t.workspaceId, t.weekStart)],
);

export const enrichmentCache = pgTable(
  "enrichment_cache",
  {
    id: serial("id").primaryKey(),
    workspaceId: workspaceIdColumn(),
    cacheKind: text("cache_kind", { enum: CACHE_KINDS }).notNull(),
    normalizedKey: text("normalized_key").notNull(),
    providerName: text("provider_name").notNull(),
    payloadJson: jsonb("payload_json").$type<unknown>().notNull(),
    fetchedAt: tstz("fetched_at").notNull(),
    expiresAt: tstz("expires_at").notNull(),
  },
  (t) => [
    uniqueIndex("enrichment_cache_key_unique").on(t.workspaceId, t.cacheKind, t.normalizedKey),
    index("enrichment_cache_expires_idx").on(t.workspaceId, t.expiresAt),
  ],
);

export const workspaceSecrets = pgTable(
  "workspace_secrets",
  {
    id: serial("id").primaryKey(),
    workspaceId: workspaceIdColumn(),
    keyName: text("key_name").notNull(),
    encryptedValue: text("encrypted_value").notNull(),
    last4: text("last4").notNull(),
    updatedAt: tstz("updated_at").notNull(),
  },
  (t) => [uniqueIndex("workspace_secrets_key_unique").on(t.workspaceId, t.keyName), index("workspace_secrets_workspace_idx").on(t.workspaceId)],
);

export const apiUsageLogs = pgTable(
  "api_usage_logs",
  {
    id: serial("id").primaryKey(),
    workspaceId: workspaceIdColumn(),
    runId: integer("run_id").references(() => runs.id, { onDelete: "restrict" }),
    provider: text("provider").notNull(),
    operation: text("operation").notNull(),
    outcome: text("outcome", { enum: API_USAGE_OUTCOMES }).notNull(),
    estimatedCostUsd: numeric("estimated_cost_usd", { precision: 12, scale: 6 }).notNull().default("0"),
    savedCostUsd: numeric("saved_cost_usd", { precision: 12, scale: 6 }).notNull().default("0"),
    createdAt: tstz("created_at").notNull(),
  },
  (t) => [index("api_usage_logs_workspace_idx").on(t.workspaceId, t.createdAt), index("api_usage_logs_run_idx").on(t.runId)],
);

export const workspaceVoiceSettings = pgTable(
  "workspace_voice_settings",
  {
    workspaceId: text("workspace_id")
      .primaryKey()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    activePreset: text("active_preset", { enum: STYLE_PRESETS }).notNull().default("direct_founder"),
    ctaStyle: text("cta_style", { enum: CTA_STYLES }).notNull().default("question_only"),
    lowercaseSubject: boolean("lowercase_subject").notNull().default(true),
    noExclamationMarks: boolean("no_exclamation_marks").notNull().default(true),
    maxWords: integer("max_words").notNull().default(54),
    maxSentences: integer("max_sentences").notNull().default(3),
    customDirectives: jsonb("custom_directives_json").$type<string[]>().notNull().default([]),
    extraBannedPhrases: jsonb("extra_banned_phrases_json").$type<string[]>().notNull().default([]),
    updatedAt: tstz("updated_at").notNull(),
  },
  (t) => [
    check("workspace_voice_settings_max_words", sql`${t.maxWords} <= 75`),
    check("workspace_voice_settings_max_sentences", sql`${t.maxSentences} <= 4`),
  ],
);

export const voiceExamples = pgTable(
  "voice_examples",
  {
    id: serial("id").primaryKey(),
    workspaceId: workspaceIdColumn(),
    kind: text("kind", { enum: VOICE_EXAMPLE_KINDS }).notNull(),
    stylePreset: text("style_preset", { enum: STYLE_PRESETS }).notNull(),
    subject: text("subject").notNull(),
    body: text("body").notNull(),
    reason: text("reason").notNull(),
    sourceDraftId: integer("source_draft_id").references(() => drafts.id, { onDelete: "restrict" }),
    sourceReplyOutcome: text("source_reply_outcome"),
    createdAt: tstz("created_at").notNull(),
  },
  (t) => [
    index("voice_examples_workspace_kind_idx").on(t.workspaceId, t.kind, t.createdAt),
    uniqueIndex("voice_examples_source_draft_unique").on(t.workspaceId, t.kind, t.sourceDraftId).where(sql`${t.sourceDraftId} IS NOT NULL`),
    index("voice_examples_source_draft_idx").on(t.sourceDraftId),
  ],
);

export const workspaceSendSettings = pgTable("workspace_send_settings", {
  workspaceId: text("workspace_id")
    .primaryKey()
    .references(() => workspaces.id, { onDelete: "cascade" }),
  autoSendEnabled: boolean("auto_send_enabled").notNull().default(false),
  timezone: text("timezone").notNull().default("UTC"),
  sendWindowStartHour: integer("send_window_start_hour").notNull().default(9),
  sendWindowEndHour: integer("send_window_end_hour").notNull().default(17),
  weekdaysOnly: boolean("weekdays_only").notNull().default(true),
  minGapSeconds: integer("min_gap_seconds").notNull().default(180),
  maxSendsPerDay: integer("max_sends_per_day").notNull().default(20),
  bounceBreakerPaused: boolean("bounce_breaker_paused").notNull().default(false),
  updatedAt: tstz("updated_at").notNull(),
}, (t) => [check("workspace_send_settings_daily_cap", sql`${t.maxSendsPerDay} <= 100`)]);

export const domainHealthChecks = pgTable(
  "domain_health_checks",
  {
    id: serial("id").primaryKey(),
    workspaceId: workspaceIdColumn(),
    domain: text("domain").notNull(),
    spfStatus: text("spf_status", { enum: DNS_CHECK_STATUSES }).notNull(),
    spfRecord: text("spf_record"),
    dmarcStatus: text("dmarc_status", { enum: DNS_CHECK_STATUSES }).notNull(),
    dmarcPolicy: text("dmarc_policy"),
    dmarcRecord: text("dmarc_record"),
    dkimStatus: text("dkim_status", { enum: DNS_CHECK_STATUSES }).notNull(),
    dkimSelectorMatched: text("dkim_selector_matched"),
    overallStatus: text("overall_status", { enum: DOMAIN_HEALTH_STATUSES }).notNull(),
    score: integer("score").notNull(),
    recommendationsJson: jsonb("recommendations_json").$type<string[]>().notNull(),
    checkedAt: tstz("checked_at").notNull(),
  },
  (t) => [index("domain_health_checks_workspace_domain_idx").on(t.workspaceId, t.domain, t.checkedAt)],
);

export const crmSyncLinks = pgTable(
  "crm_sync_links",
  {
    id: serial("id").primaryKey(),
    workspaceId: workspaceIdColumn(),
    provider: text("provider", { enum: CRM_SYNC_PROVIDERS }).notNull(),
    entityType: text("entity_type", { enum: CRM_SYNC_ENTITY_TYPES }).notNull(),
    localId: integer("local_id").notNull(),
    remoteId: text("remote_id").notNull(),
    remoteStage: text("remote_stage"),
    status: text("status", { enum: CRM_SYNC_STATUSES }).notNull(),
    lastError: text("last_error"),
    lastSyncedAt: tstz("last_synced_at").notNull(),
    createdAt: tstz("created_at").notNull(),
  },
  (t) => [
    uniqueIndex("crm_sync_links_unique").on(t.workspaceId, t.provider, t.entityType, t.localId),
    index("crm_sync_links_workspace_idx").on(t.workspaceId, t.provider, t.entityType),
    check("crm_sync_links_provider_valid", oneOf(t.provider, CRM_SYNC_PROVIDERS)),
    check("crm_sync_links_entity_valid", oneOf(t.entityType, CRM_SYNC_ENTITY_TYPES)),
    check("crm_sync_links_status_valid", oneOf(t.status, CRM_SYNC_STATUSES)),
  ],
);

export const users = pgTable(
  "users",
  {
    id: serial("id").primaryKey(),
    email: text("email").notNull(),
    name: text("name").notNull(),
    passwordHash: text("password_hash").notNull(),
    createdAt: tstz("created_at").notNull(),
  },
  (t) => [
    uniqueIndex("users_email_unique").on(t.email),
    check("users_email_lower", sql`${t.email} = lower(${t.email})`),
    check("users_email_present", nonBlank(t.email)),
    check("users_name_present", nonBlank(t.name)),
    check("users_password_hash_present", nonBlank(t.passwordHash)),
  ],
);

export const workspacePlans = pgTable(
  "workspace_plans",
  {
    workspaceId: text("workspace_id")
      .primaryKey()
      .references(() => workspaces.id, { onDelete: "restrict" }),
    planTier: text("plan_tier", { enum: PLAN_TIERS }).notNull(),
    status: text("status", { enum: PLAN_STATUSES }).notNull(),
    stripeCustomerId: text("stripe_customer_id"),
    stripeSubscriptionId: text("stripe_subscription_id"),
    monthlyEnrichmentLimit: integer("monthly_enrichment_limit").notNull(),
    monthlyDraftLimit: integer("monthly_draft_limit").notNull(),
    monthlySendLimit: integer("monthly_send_limit").notNull(),
    allowLiveSend: boolean("allow_live_send").notNull(),
    updatedAt: tstz("updated_at").notNull(),
  },
  (t) => [
    check("workspace_plans_tier_valid", oneOf(t.planTier, PLAN_TIERS)),
    check("workspace_plans_status_valid", oneOf(t.status, PLAN_STATUSES)),
    check("workspace_plans_enrichment_limit", sql`${t.monthlyEnrichmentLimit} >= 0`),
    check("workspace_plans_draft_limit", sql`${t.monthlyDraftLimit} >= 0`),
    check("workspace_plans_send_limit", sql`${t.monthlySendLimit} >= 0`),
  ],
);

export const workspaceMembers = pgTable(
  "workspace_members",
  {
    id: serial("id").primaryKey(),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "restrict" }),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    role: text("role", { enum: WORKSPACE_ROLES }).notNull(),
    createdAt: tstz("created_at").notNull(),
  },
  (t) => [
    uniqueIndex("workspace_members_unique").on(t.workspaceId, t.userId),
    index("workspace_members_user_idx").on(t.userId),
    index("workspace_members_workspace_idx").on(t.workspaceId),
    check("workspace_members_role_valid", oneOf(t.role, WORKSPACE_ROLES)),
  ],
);

export const sessions = pgTable(
  "sessions",
  {
    id: serial("id").primaryKey(),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    tokenHash: text("token_hash").notNull(),
    activeWorkspaceId: text("active_workspace_id").references(() => workspaces.id, { onDelete: "restrict" }),
    expiresAt: tstz("expires_at").notNull(),
    createdAt: tstz("created_at").notNull(),
  },
  (t) => [
    uniqueIndex("sessions_token_hash_unique").on(t.tokenHash),
    index("sessions_user_idx").on(t.userId),
    index("sessions_active_workspace_idx").on(t.activeWorkspaceId),
    check("sessions_token_hash_present", sql`length(trim(${t.tokenHash})) = 64`),
  ],
);

export const events = pgTable(
  "events",
  {
    id: serial("id").primaryKey(),
    workspaceId: workspaceIdColumn(),
    timestamp: tstz("timestamp").notNull(),
    runId: integer("run_id").references(() => runs.id, { onDelete: "restrict" }),
    entityType: text("entity_type", { enum: ENTITY_TYPES }).notNull(),
    entityId: integer("entity_id"),
    action: text("action").notNull(),
    outcome: text("outcome", { enum: OUTCOMES }).notNull(),
    actor: text("actor").notNull(),
    details: jsonb("details").$type<Record<string, unknown>>().notNull(),
  },
  (t) => [
    index("events_outcome_idx").on(t.outcome),
    index("events_run_idx").on(t.runId),
    index("events_entity_idx").on(t.entityType, t.entityId),
    index("events_workspace_idx").on(t.workspaceId),
    index("events_workspace_created_idx").on(t.workspaceId, t.timestamp),
  ],
);

export const brainDocuments = pgTable(
  "brain_documents",
  {
    id: serial("id").primaryKey(),
    workspaceId: workspaceIdColumn(),
    filename: text("filename", { enum: BRAIN_DOCUMENT_FILENAMES }).notNull(),
    content: text("content").notNull(),
    version: integer("version").notNull().default(1),
    updatedBy: text("updated_by").notNull(),
    updatedAt: tstz("updated_at").notNull(),
  },
  (t) => [
    uniqueIndex("brain_documents_workspace_filename_unique").on(t.workspaceId, t.filename),
    index("brain_documents_workspace_idx").on(t.workspaceId),
    check("brain_documents_filename_valid", oneOf(t.filename, BRAIN_DOCUMENT_FILENAMES)),
    check("brain_documents_version_valid", sql`${t.version} >= 1`),
  ],
);

export const brainDocumentRevisions = pgTable(
  "brain_document_revisions",
  {
    id: serial("id").primaryKey(),
    workspaceId: workspaceIdColumn(),
    filename: text("filename", { enum: BRAIN_DOCUMENT_FILENAMES }).notNull(),
    version: integer("version").notNull(),
    content: text("content").notNull(),
    diffSummary: text("diff_summary").notNull(),
    updatedBy: text("updated_by").notNull(),
    createdAt: tstz("created_at").notNull(),
  },
  (t) => [
    uniqueIndex("brain_document_revisions_unique").on(t.workspaceId, t.filename, t.version),
    index("brain_document_revisions_workspace_idx").on(t.workspaceId, t.filename, t.createdAt),
    check("brain_document_revisions_filename_valid", oneOf(t.filename, BRAIN_DOCUMENT_FILENAMES)),
    check("brain_document_revisions_version_valid", sql`${t.version} >= 1`),
  ],
);
