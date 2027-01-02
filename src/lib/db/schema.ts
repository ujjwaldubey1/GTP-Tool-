import { sql, type SQL } from "drizzle-orm";
import {
  check,
  index,
  integer,
  real,
  sqliteTable,
  text,
  uniqueIndex,
  type AnySQLiteColumn,
} from "drizzle-orm/sqlite-core";
import type { ResearchBrief, ValidatorCheck } from "../drafting/types";
import {
  ACCOUNT_STATUSES,
  APPROVAL_DECISIONS,
  CTA_STYLES,
  DRAFT_LIMITS,
  NON_HUMAN_APPROVERS,
  STYLE_PRESETS,
  VOICE_EXAMPLE_KINDS,
  REPLY_OUTCOMES,
  SEND_MODES,
  SEND_STATUSES,
  SEQUENCE_STATUSES,
  SEQUENCE_STEP_STATUSES,
  SENDER_INBOX_STATUSES,
  SENDER_PROVIDER_KINDS,
  DNS_CHECK_STATUSES,
  DOMAIN_HEALTH_STATUSES,
  CRM_SYNC_PROVIDERS,
  CRM_SYNC_ENTITY_TYPES,
  CRM_SYNC_STATUSES,
  UNSUBSCRIBE_LINE,
  DRAFT_STATUSES,
  INBOUND_ENRICHMENT_STATUSES,
  INBOUND_ROUTES,
  INBOUND_STATUSES,
  NOTIFICATION_STATUSES,
  ATTEMPT_STATUSES,
  ENRICHMENT_STAGES,
  EMAIL_VERIFICATION_STATUSES,
  ENTITY_TYPES,
  EVIDENCE_KINDS,
  OPPORTUNITY_STATUSES,
  PROVIDER_OPERATIONS,
  OUTCOMES,
  QUALIFICATION_STATUSES,
  RUN_KINDS,
  RUN_STATUSES,
  SUPPRESSION_TYPES,
  WEBHOOK_PROVIDERS,
  WEBHOOK_STATUSES,
  PLAN_TIERS,
  PLAN_STATUSES,
  WORKSPACE_ROLES,
} from "../domain/constants";

function oneOf(column: AnySQLiteColumn, values: readonly string[]): SQL {
  return sql`${column} IN (${sql.raw(values.map((v) => `'${v}'`).join(", "))})`;
}

function httpUrl(column: AnySQLiteColumn): SQL {
  return sql`(${column} LIKE 'http://_%' OR ${column} LIKE 'https://_%')`;
}

function isoDate(column: AnySQLiteColumn): SQL {
  return sql`${column} GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]'`;
}

function utcTimestamp(column: AnySQLiteColumn): SQL {
  return sql`${column} GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9].[0-9][0-9][0-9]Z'`;
}

function nonBlank(column: AnySQLiteColumn): SQL {
  return sql`length(trim(${column})) > 0`;
}

export const workspaces = sqliteTable(
  "workspaces",
  {
    id: text("id").primaryKey(),
    slug: text("slug").notNull(),
    name: text("name").notNull(),
    productName: text("product_name").notNull(),
    productUrl: text("product_url"),
    tagline: text("tagline"),
    doNotPitch: text("do_not_pitch_json", { mode: "json" }).$type<string[]>().notNull().default([]),
    defaultOwner: text("default_owner"),
    onboardingCompleted: integer("onboarding_completed", { mode: "boolean" }).notNull().default(false),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (t) => [
    uniqueIndex("workspaces_slug_unique").on(t.slug),
    check("workspaces_id_slug", sql`${t.id} = ${t.slug}`),
    check("workspaces_name_present", nonBlank(t.name)),
    check("workspaces_product_name_present", nonBlank(t.productName)),
    check("workspaces_onboarding_completed", sql`${t.onboardingCompleted} IN (0, 1)`),
    check("workspaces_created_at_utc", utcTimestamp(t.createdAt)),
    check("workspaces_updated_at_utc", utcTimestamp(t.updatedAt)),
  ],
);

export const workspaceState = sqliteTable("workspace_state", {
  id: text("id").primaryKey(),
  workspaceId: text("workspace_id")
    .notNull()
    .references(() => workspaces.id, { onDelete: "restrict" }),
});

const workspaceIdColumn = () =>
  text("workspace_id")
    .notNull()
    .default("default")
    .references(() => workspaces.id, { onDelete: "restrict" });

export const accounts = sqliteTable(
  "accounts",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    workspaceId: workspaceIdColumn(),
    domain: text("domain").notNull(),
    name: text("name").notNull(),
    segment: text("segment"),
    status: text("status", { enum: ACCOUNT_STATUSES }).notNull().default("new"),
    sourceUrl: text("source_url").notNull(),
    sourceDate: text("source_date").notNull(),
    checkedAt: text("checked_at").notNull(),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
    icpFitScore: integer("icp_fit_score"),
    icpFitReasoning: text("icp_fit_reasoning"),
    rawLogId: integer("raw_log_id").references((): AnySQLiteColumn => providerRawLogs.id, {
      onDelete: "restrict",
    }),
    qualificationStatus: text("qualification_status", { enum: QUALIFICATION_STATUSES }),
    qualificationScore: integer("qualification_score"),
    qualificationReasons: text("qualification_reasons_json", { mode: "json" }).$type<string[]>(),
    qualifiedAt: text("qualified_at"),
  },
  (t) => [
    uniqueIndex("accounts_workspace_domain_unique").on(t.workspaceId, t.domain),
    index("accounts_workspace_idx").on(t.workspaceId),
    check("accounts_domain_normalized", sql`${t.domain} = lower(${t.domain}) AND ${t.domain} LIKE '_%._%' AND ${t.domain} NOT LIKE 'www.%'`),
    check("accounts_name_present", nonBlank(t.name)),
    check("accounts_status_valid", oneOf(t.status, ACCOUNT_STATUSES)),
    check("accounts_source_url_valid", httpUrl(t.sourceUrl)),
    check("accounts_source_date_valid", isoDate(t.sourceDate)),
    check("accounts_checked_at_utc", utcTimestamp(t.checkedAt)),
    check("accounts_created_at_utc", utcTimestamp(t.createdAt)),
    check("accounts_updated_at_utc", utcTimestamp(t.updatedAt)),
  ],
);

export const people = sqliteTable(
  "people",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    workspaceId: workspaceIdColumn(),
    personKey: text("person_key").notNull(),
    accountId: integer("account_id")
      .notNull()
      .references(() => accounts.id, { onDelete: "restrict" }),
    name: text("name").notNull(),
    title: text("title"),
    profileUrl: text("profile_url"),
    email: text("email"),
    emailVerificationStatus: text("email_verification_status", {
      enum: EMAIL_VERIFICATION_STATUSES,
    })
      .notNull()
      .default("unchecked"),
    verifiedAt: text("verified_at"),
    sourceUrl: text("source_url").notNull(),
    checkedAt: text("checked_at").notNull(),
    emailSource: text("email_source"),
    emailFoundAt: text("email_found_at"),
    droppedEmail: text("dropped_email"),
    droppedAt: text("dropped_at"),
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
    check(
      "people_verification_consistent",
      sql`(${t.email} IS NULL AND ${t.emailVerificationStatus} = 'unchecked' AND ${t.verifiedAt} IS NULL)
        OR (${t.email} IS NOT NULL AND ${t.emailVerificationStatus} = 'unchecked' AND ${t.verifiedAt} IS NULL)
        OR (${t.email} IS NOT NULL AND ${t.emailVerificationStatus} <> 'unchecked' AND ${t.verifiedAt} IS NOT NULL AND ${utcTimestamp(t.verifiedAt)})`,
    ),
    check("people_source_url_valid", httpUrl(t.sourceUrl)),
    check("people_checked_at_utc", utcTimestamp(t.checkedAt)),
  ],
);

export const signals = sqliteTable(
  "signals",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    workspaceId: workspaceIdColumn(),
    signalKey: text("signal_key").notNull(),
    accountId: integer("account_id")
      .notNull()
      .references(() => accounts.id, { onDelete: "restrict" }),
    signalType: text("signal_type").notNull(),
    description: text("description").notNull(),
    sourceUrl: text("source_url").notNull(),
    signalDate: text("signal_date").notNull(),
    checkedAt: text("checked_at").notNull(),
    evidenceKind: text("evidence_kind", { enum: EVIDENCE_KINDS }),
    fitScore: integer("fit_score"),
    timingScore: integer("timing_score"),
    strengthScore: integer("strength_score"),
    sourceScore: integer("source_score"),
    totalScore: integer("total_score"),
    whyNow: text("why_now"),
    rawLogId: integer("raw_log_id").references((): AnySQLiteColumn => providerRawLogs.id, {
      onDelete: "restrict",
    }),
  },
  (t) => [
    uniqueIndex("signals_workspace_signal_key_unique").on(t.workspaceId, t.signalKey),
    uniqueIndex("signals_dedupe_unique").on(t.accountId, t.sourceUrl, t.signalType),
    index("signals_workspace_idx").on(t.workspaceId),
    check("signals_key_present", nonBlank(t.signalKey)),
    check("signals_type_present", nonBlank(t.signalType)),
    check("signals_description_present", nonBlank(t.description)),
    check("signals_source_url_valid", httpUrl(t.sourceUrl)),
    check("signals_signal_date_valid", isoDate(t.signalDate)),
    check("signals_checked_at_utc", utcTimestamp(t.checkedAt)),
  ],
);

export const outreachOpportunities = sqliteTable(
  "outreach_opportunities",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    workspaceId: workspaceIdColumn(),
    personId: integer("person_id")
      .notNull()
      .references(() => people.id, { onDelete: "restrict" }),
    signalId: integer("signal_id")
      .notNull()
      .references(() => signals.id, { onDelete: "restrict" }),
    sourceUrl: text("source_url").notNull(),
    status: text("status", { enum: OPPORTUNITY_STATUSES }).notNull().default("held"),
    createdAt: text("created_at").notNull(),
  },
  (t) => [
    uniqueIndex("outreach_opportunities_dedupe_unique").on(t.personId, t.signalId, t.sourceUrl),
    index("outreach_opportunities_workspace_idx").on(t.workspaceId),
    check("outreach_opportunities_source_url_valid", httpUrl(t.sourceUrl)),
    check("outreach_opportunities_status_valid", oneOf(t.status, OPPORTUNITY_STATUSES)),
    check("outreach_opportunities_created_at_utc", utcTimestamp(t.createdAt)),
  ],
);

export const suppression = sqliteTable(
  "suppression",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    workspaceId: workspaceIdColumn(),
    type: text("type", { enum: SUPPRESSION_TYPES }).notNull(),
    value: text("value").notNull(),
    reason: text("reason").notNull(),
    addedBy: text("added_by").notNull(),
    createdAt: text("created_at").notNull(),
  },
  (t) => [
    uniqueIndex("suppression_workspace_type_value_unique").on(t.workspaceId, t.type, t.value),
    index("suppression_workspace_idx").on(t.workspaceId),
    check("suppression_type_valid", oneOf(t.type, SUPPRESSION_TYPES)),
    check("suppression_value_normalized", sql`${nonBlank(t.value)} AND ${t.value} = lower(${t.value})`),
    check("suppression_reason_present", nonBlank(t.reason)),
    check("suppression_added_by_present", nonBlank(t.addedBy)),
    check("suppression_created_at_utc", utcTimestamp(t.createdAt)),
  ],
);

export const runs = sqliteTable(
  "runs",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    workspaceId: workspaceIdColumn(),
    kind: text("kind", { enum: RUN_KINDS }).notNull(),
    status: text("status", { enum: RUN_STATUSES }).notNull().default("running"),
    startedAt: text("started_at").notNull(),
    endedAt: text("ended_at"),
    createdCount: integer("created_count").notNull().default(0),
    duplicateCount: integer("duplicate_count").notNull().default(0),
    rejectedCount: integer("rejected_count").notNull().default(0),
    suppressedCount: integer("suppressed_count").notNull().default(0),
  },
  (t) => [
    check("runs_kind_valid", oneOf(t.kind, RUN_KINDS)),
    check("runs_status_valid", oneOf(t.status, RUN_STATUSES)),
    check("runs_started_at_utc", utcTimestamp(t.startedAt)),
    check("runs_ended_at_utc", sql`${t.endedAt} IS NULL OR ${utcTimestamp(t.endedAt)}`),
    check(
      "runs_counts_non_negative",
      sql`${t.createdCount} >= 0 AND ${t.duplicateCount} >= 0 AND ${t.rejectedCount} >= 0 AND ${t.suppressedCount} >= 0`,
    ),
    index("runs_workspace_idx").on(t.workspaceId),
  ],
);

export const providerRawLogs = sqliteTable(
  "provider_raw_logs",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    workspaceId: workspaceIdColumn(),
    runId: integer("run_id")
      .notNull()
      .references(() => runs.id, { onDelete: "restrict" }),
    provider: text("provider").notNull(),
    endpoint: text("endpoint").notNull(),
    operation: text("operation", { enum: PROVIDER_OPERATIONS }).notNull(),
    queryOrDomain: text("query_or_domain").notNull(),
    requestSummary: text("request_summary_json", { mode: "json" }).$type<Record<string, unknown>>().notNull(),
    response: text("response_json", { mode: "json" }).$type<unknown>().notNull(),
    httpStatus: integer("http_status"),
    createdAt: text("created_at").notNull(),
  },
  (t) => [
    index("provider_raw_logs_run_idx").on(t.runId),
    index("provider_raw_logs_query_idx").on(t.queryOrDomain),
    check("provider_raw_logs_provider_present", nonBlank(t.provider)),
    check("provider_raw_logs_operation_valid", oneOf(t.operation, PROVIDER_OPERATIONS)),
    check("provider_raw_logs_request_json", sql`json_valid(${t.requestSummary})`),
    check("provider_raw_logs_response_json", sql`json_valid(${t.response})`),
    check("provider_raw_logs_created_at_utc", utcTimestamp(t.createdAt)),
  ],
);

export const enrichmentAttempts = sqliteTable(
  "enrichment_attempts",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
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
    rawResponse: text("raw_response_json", { mode: "json" }).$type<unknown>(),
    createdAt: text("created_at").notNull(),
  },
  (t) => [
    index("enrichment_attempts_person_idx").on(t.personId),
    index("enrichment_attempts_account_idx").on(t.accountId),
    index("enrichment_attempts_run_idx").on(t.runId),
    check("enrichment_attempts_stage_valid", oneOf(t.stage, ENRICHMENT_STAGES)),
    check("enrichment_attempts_status_valid", oneOf(t.status, ATTEMPT_STATUSES)),
    check("enrichment_attempts_provider_present", nonBlank(t.providerName)),
    check("enrichment_attempts_verdict_valid", sql`${t.verdict} IS NULL OR ${oneOf(t.verdict, EMAIL_VERIFICATION_STATUSES)}`),
    check("enrichment_attempts_raw_json", sql`${t.rawResponse} IS NULL OR json_valid(${t.rawResponse})`),
    check("enrichment_attempts_created_at_utc", utcTimestamp(t.createdAt)),
  ],
);

export const drafts = sqliteTable(
  "drafts",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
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
    researchBrief: text("research_brief_json", { mode: "json" }).$type<ResearchBrief>(),
    validatorChecks: text("validator_checks_json", { mode: "json" }).$type<ValidatorCheck[]>(),
    dropReason: text("drop_reason"),
    providerName: text("provider_name").notNull(),
    modelName: text("model_name").notNull(),
    stylePreset: text("style_preset", { enum: STYLE_PRESETS }).notNull().default("direct_founder"),
    createdAt: text("created_at").notNull(),
  },
  (t) => [
    uniqueIndex("drafts_active_opportunity_unique").on(t.opportunityId).where(sql`${t.status} <> 'dropped'`),
    index("drafts_status_idx").on(t.status),
    index("drafts_run_idx").on(t.runId),
    index("drafts_account_idx").on(t.accountId),
    index("drafts_workspace_idx").on(t.workspaceId),
    check("drafts_status_valid", oneOf(t.status, DRAFT_STATUSES)),
    check("drafts_provider_present", sql`${nonBlank(t.providerName)} AND ${nonBlank(t.modelName)}`),
    check("drafts_counts_valid", sql`(${t.wordCount} IS NULL OR ${t.wordCount} >= 0) AND (${t.sentenceCount} IS NULL OR ${t.sentenceCount} >= 0)`),
    check("drafts_signal_url_valid", sql`${t.citedSignalUrl} IS NULL OR ${httpUrl(t.citedSignalUrl)}`),
    check("drafts_proof_url_valid", sql`${t.citedProofUrl} IS NULL OR ${httpUrl(t.citedProofUrl)}`),
    check("drafts_brief_json", sql`${t.researchBrief} IS NULL OR json_valid(${t.researchBrief})`),
    check("drafts_checks_json", sql`${t.validatorChecks} IS NULL OR json_valid(${t.validatorChecks})`),
    check("drafts_created_at_utc", utcTimestamp(t.createdAt)),
    check("drafts_style_preset_valid", oneOf(t.stylePreset, STYLE_PRESETS)),
    check(
      "drafts_status_consistent",
      sql`(${t.status} = 'dropped' AND ${t.dropReason} IS NOT NULL AND ${nonBlank(t.dropReason)})
        OR (${t.status} IN ('pending_review', 'approved', 'rejected', 'sent') AND ${t.dropReason} IS NULL
          AND ${t.opportunityId} IS NOT NULL AND ${t.personId} IS NOT NULL AND ${t.signalId} IS NOT NULL
          AND ${t.subject} IS NOT NULL AND ${nonBlank(t.subject)} AND ${t.body} IS NOT NULL AND ${nonBlank(t.body)}
          AND ${t.wordCount} IS NOT NULL AND ${t.wordCount} BETWEEN 1 AND ${sql.raw(String(DRAFT_LIMITS.maxWords))}
          AND ${t.sentenceCount} IS NOT NULL AND ${t.sentenceCount} BETWEEN 1 AND ${sql.raw(String(DRAFT_LIMITS.maxSentences))}
          AND ${t.citedSignalUrl} IS NOT NULL AND ${t.citedProofUrl} IS NOT NULL
          AND ${t.researchBrief} IS NOT NULL AND ${t.validatorChecks} IS NOT NULL)`,
    ),
  ],
);

export const approvals = sqliteTable(
  "approvals",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    workspaceId: workspaceIdColumn(),
    draftId: integer("draft_id")
      .notNull()
      .references(() => drafts.id, { onDelete: "restrict" }),
    decision: text("decision", { enum: APPROVAL_DECISIONS }).notNull(),
    approverName: text("approver_name").notNull(),
    reason: text("reason"),
    editedSubject: text("edited_subject"),
    editedBody: text("edited_body"),
    decidedAt: text("decided_at").notNull(),
  },
  (t) => [
    uniqueIndex("approvals_draft_unique").on(t.draftId),
    check("approvals_decision_valid", oneOf(t.decision, APPROVAL_DECISIONS)),
    check(
      "approvals_approver_named",
      sql`length(trim(${t.approverName})) >= 2 AND lower(trim(${t.approverName})) NOT IN (${sql.raw(NON_HUMAN_APPROVERS.map((n) => `'${n}'`).join(", "))})`,
    ),
    check("approvals_reason_present", sql`${t.decision} = 'approved' OR (${t.reason} IS NOT NULL AND ${nonBlank(t.reason)})`),
    check("approvals_edits_valid", sql`(${t.editedSubject} IS NULL OR ${nonBlank(t.editedSubject)}) AND (${t.editedBody} IS NULL OR ${nonBlank(t.editedBody)})`),
    check("approvals_decided_at_utc", utcTimestamp(t.decidedAt)),
  ],
);

export const sends = sqliteTable(
  "sends",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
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
    sentAt: text("sent_at").notNull(),
    sequenceStepId: integer("sequence_step_id"),
    senderInboxId: integer("sender_inbox_id"),
  },
  (t) => [
    uniqueIndex("sends_draft_legacy_unique").on(t.draftId).where(sql`${t.sequenceStepId} IS NULL`),
    uniqueIndex("sends_sequence_step_unique").on(t.sequenceStepId).where(sql`${t.sequenceStepId} IS NOT NULL`),
    index("sends_sent_at_idx").on(t.sentAt),
    check("sends_mode_valid", oneOf(t.mode, SEND_MODES)),
    check("sends_status_valid", oneOf(t.status, SEND_STATUSES)),
    check(
      "sends_status_consistent",
      sql`(${t.status} = 'failed' AND ${t.errorMessage} IS NOT NULL AND ${nonBlank(t.errorMessage)})
        OR (${t.status} = 'dry_run_logged' AND ${t.mode} = 'dry_run' AND ${t.errorMessage} IS NULL)
        OR (${t.status} = 'sent' AND ${t.mode} = 'live' AND ${t.errorMessage} IS NULL AND ${t.providerMessageId} IS NOT NULL)`,
    ),
    check("sends_provider_present", nonBlank(t.providerName)),
    check("sends_recipient_normalized", sql`${t.recipientEmail} = lower(${t.recipientEmail}) AND ${t.recipientEmail} LIKE '_%@_%._%'`),
    check("sends_subject_present", nonBlank(t.subject)),
    check("sends_unsubscribe_present", sql`instr(${t.finalBody}, ${sql.raw(`'${UNSUBSCRIBE_LINE.replace(/'/g, "''")}'`)}) > 0`),
    check("sends_sent_at_utc", utcTimestamp(t.sentAt)),
  ],
);

export const replies = sqliteTable(
  "replies",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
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
    receivedAt: text("received_at").notNull(),
    loggedAt: text("logged_at").notNull(),
  },
  (t) => [
    index("replies_send_idx").on(t.sendId),
    uniqueIndex("replies_terminal_unique").on(t.sendId, t.outcome).where(sql`${t.outcome} IN ('opt_out', 'hard_bounce')`),
    check("replies_outcome_valid", oneOf(t.outcome, REPLY_OUTCOMES)),
    check("replies_received_at_utc", utcTimestamp(t.receivedAt)),
    check("replies_logged_at_utc", utcTimestamp(t.loggedAt)),
  ],
);

export const inboundLeads = sqliteTable(
  "inbound_leads",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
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
    suppressionFlag: integer("suppression_flag", { mode: "boolean" }).notNull().default(false),
    briefText: text("brief_text"),
    notificationStatus: text("notification_status", { enum: NOTIFICATION_STATUSES }),
    notificationError: text("notification_error"),
    rawEnrichment: text("raw_enrichment_json", { mode: "json" }).$type<unknown>(),
    receivedAt: text("received_at").notNull(),
    completedAt: text("completed_at"),
  },
  (t) => [
    index("inbound_leads_email_idx").on(t.email, t.receivedAt),
    index("inbound_leads_workspace_idx").on(t.workspaceId),
    check("inbound_leads_email_normalized", sql`${t.email} = lower(trim(${t.email})) AND ${t.email} LIKE '_%@_%._%'`),
    check("inbound_leads_domain_normalized", sql`${t.domain} = lower(${t.domain}) AND ${t.domain} LIKE '_%._%' AND ${t.domain} NOT LIKE 'www.%'`),
    check("inbound_leads_status_valid", oneOf(t.status, INBOUND_STATUSES)),
    check("inbound_leads_enrichment_valid", oneOf(t.enrichmentStatus, INBOUND_ENRICHMENT_STATUSES)),
    check("inbound_leads_duration_valid", sql`${t.enrichmentDurationMs} IS NULL OR ${t.enrichmentDurationMs} >= 0`),
    check("inbound_leads_route_valid", sql`${t.routeBucket} IS NULL OR ${oneOf(t.routeBucket, INBOUND_ROUTES)}`),
    check("inbound_leads_suppression_valid", sql`${t.suppressionFlag} IN (0, 1)`),
    check("inbound_leads_notification_valid", sql`${t.notificationStatus} IS NULL OR ${oneOf(t.notificationStatus, NOTIFICATION_STATUSES)}`),
    check("inbound_leads_raw_json", sql`${t.rawEnrichment} IS NULL OR json_valid(${t.rawEnrichment})`),
    check("inbound_leads_received_at_utc", utcTimestamp(t.receivedAt)),
    check("inbound_leads_completed_at_utc", sql`${t.completedAt} IS NULL OR ${utcTimestamp(t.completedAt)}`),
    check(
      "inbound_leads_routed_complete",
      sql`${t.status} NOT IN ('routed', 'fallback_human') OR (
        ${t.routeBucket} IS NOT NULL AND ${t.assignedOwner} IS NOT NULL AND ${nonBlank(t.assignedOwner)}
        AND ${t.briefText} IS NOT NULL AND ${t.briefText} LIKE 'Who: %' AND ${t.completedAt} IS NOT NULL)`,
    ),
    check(
      "inbound_leads_fallback_consistent",
      sql`(${t.status} <> 'fallback_human' OR (${t.routeBucket} = 'fallback_human' AND ${t.fallbackReason} IS NOT NULL AND ${nonBlank(t.fallbackReason)}))
        AND (${t.status} <> 'routed' OR (${t.routeBucket} <> 'fallback_human' AND ${t.fallbackReason} IS NULL AND ${t.suppressionFlag} = 0
          AND ${t.enrichmentStatus} IN ('success', 'dry_run')))`,
    ),
    check(
      "inbound_leads_notification_consistent",
      sql`(${t.notificationStatus} IS NULL OR ${t.briefText} IS NOT NULL)
        AND (${t.notificationStatus} IS NOT 'failed' OR (${t.notificationError} IS NOT NULL AND ${nonBlank(t.notificationError)}))`,
    ),
  ],
);

export const webhookDeliveries = sqliteTable(
  "webhook_deliveries",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    workspaceId: workspaceIdColumn(),
    deliveryKey: text("delivery_key").notNull(),
    provider: text("provider", { enum: WEBHOOK_PROVIDERS }).notNull().default("exa_monitor"),
    status: text("status", { enum: WEBHOOK_STATUSES }).notNull(),
    itemsReceived: integer("items_received").notNull().default(0),
    signalsCreated: integer("signals_created").notNull().default(0),
    signalsRejected: integer("signals_rejected").notNull().default(0),
    receivedAt: text("received_at").notNull(),
  },
  (t) => [
    uniqueIndex("webhook_deliveries_key_unique").on(t.deliveryKey),
    check("webhook_deliveries_key_present", nonBlank(t.deliveryKey)),
    check("webhook_deliveries_provider_valid", oneOf(t.provider, WEBHOOK_PROVIDERS)),
    check("webhook_deliveries_status_valid", oneOf(t.status, WEBHOOK_STATUSES)),
    check(
      "webhook_deliveries_counts_valid",
      sql`${t.itemsReceived} >= 0 AND ${t.signalsCreated} >= 0 AND ${t.signalsRejected} >= 0 AND ${t.signalsCreated} + ${t.signalsRejected} <= ${t.itemsReceived}`,
    ),
    check("webhook_deliveries_invalid_empty", sql`${t.status} <> 'invalid_signature' OR ${t.itemsReceived} = 0`),
    check("webhook_deliveries_received_at_utc", utcTimestamp(t.receivedAt)),
  ],
);

export const weeklyMetrics = sqliteTable(
  "weekly_metrics",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    workspaceId: workspaceIdColumn(),
    weekStart: text("week_start").notNull(),
    rowsKept: integer("rows_kept").notNull(),
    draftsQueued: integer("drafts_queued").notNull(),
    sendsCount: integer("sends_count").notNull(),
    hardBouncesCount: integer("hard_bounces_count").notNull(),
    bounceRate: real("bounce_rate").notNull(),
    repliesCount: integer("replies_count").notNull(),
    optOutsCount: integer("opt_outs_count").notNull(),
    meetingsCount: integer("meetings_count").notNull(),
    inboundCount: integer("inbound_count").notNull(),
    inboundMedianMs: integer("inbound_median_ms"),
    computedAt: text("computed_at").notNull(),
  },
  (t) => [
    uniqueIndex("weekly_metrics_workspace_week_unique").on(t.workspaceId, t.weekStart),
    check("weekly_metrics_week_monday", sql`${isoDate(t.weekStart)} AND strftime('%w', ${t.weekStart}) = '1'`),
    check(
      "weekly_metrics_counts_valid",
      sql`${t.rowsKept} >= 0 AND ${t.draftsQueued} >= 0 AND ${t.sendsCount} >= 0 AND ${t.hardBouncesCount} >= 0 AND ${t.hardBouncesCount} <= ${t.sendsCount}
        AND ${t.repliesCount} >= 0 AND ${t.optOutsCount} >= 0 AND ${t.optOutsCount} <= ${t.repliesCount}
        AND ${t.meetingsCount} >= 0 AND ${t.meetingsCount} <= ${t.repliesCount} AND ${t.inboundCount} >= 0
        AND (${t.inboundMedianMs} IS NULL OR ${t.inboundMedianMs} >= 0)`,
    ),
    check("weekly_metrics_bounce_rate_valid", sql`${t.bounceRate} >= 0 AND ${t.bounceRate} <= 1`),
    check("weekly_metrics_computed_at_utc", utcTimestamp(t.computedAt)),
  ],
);

export const CACHE_KINDS = ["domain_signals", "domain_people", "email_finder", "email_verify"] as const;
export type CacheKind = (typeof CACHE_KINDS)[number];

export const API_USAGE_OUTCOMES = ["paid_call", "cache_hit", "prefilter_saved", "dry_run"] as const;
export type ApiUsageOutcome = (typeof API_USAGE_OUTCOMES)[number];

export const enrichmentCache = sqliteTable(
  "enrichment_cache",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    workspaceId: workspaceIdColumn(),
    cacheKind: text("cache_kind", { enum: CACHE_KINDS }).notNull(),
    normalizedKey: text("normalized_key").notNull(),
    providerName: text("provider_name").notNull(),
    payloadJson: text("payload_json", { mode: "json" }).$type<unknown>().notNull(),
    fetchedAt: text("fetched_at").notNull(),
    expiresAt: text("expires_at").notNull(),
  },
  (t) => [
    uniqueIndex("enrichment_cache_key_unique").on(t.workspaceId, t.cacheKind, t.normalizedKey),
    check("enrichment_cache_kind_valid", oneOf(t.cacheKind, CACHE_KINDS)),
    check("enrichment_cache_key_present", nonBlank(t.normalizedKey)),
    check("enrichment_cache_provider_present", nonBlank(t.providerName)),
    check("enrichment_cache_payload_json", sql`json_valid(${t.payloadJson})`),
    check("enrichment_cache_fetched_at_utc", utcTimestamp(t.fetchedAt)),
    check("enrichment_cache_expires_at_utc", utcTimestamp(t.expiresAt)),
  ],
);

export const workspaceSecrets = sqliteTable(
  "workspace_secrets",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    workspaceId: workspaceIdColumn(),
    keyName: text("key_name").notNull(),
    encryptedValue: text("encrypted_value").notNull(),
    last4: text("last4").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (t) => [
    uniqueIndex("workspace_secrets_key_unique").on(t.workspaceId, t.keyName),
    check("workspace_secrets_key_present", nonBlank(t.keyName)),
    check("workspace_secrets_encrypted_present", nonBlank(t.encryptedValue)),
    check("workspace_secrets_updated_at_utc", utcTimestamp(t.updatedAt)),
  ],
);

export const apiUsageLogs = sqliteTable(
  "api_usage_logs",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    workspaceId: workspaceIdColumn(),
    runId: integer("run_id").references(() => runs.id, { onDelete: "restrict" }),
    provider: text("provider").notNull(),
    operation: text("operation").notNull(),
    outcome: text("outcome", { enum: API_USAGE_OUTCOMES }).notNull(),
    estimatedCostUsd: real("estimated_cost_usd").notNull().default(0),
    savedCostUsd: real("saved_cost_usd").notNull().default(0),
    createdAt: text("created_at").notNull(),
  },
  (t) => [
    index("api_usage_logs_workspace_idx").on(t.workspaceId, t.createdAt),
    check("api_usage_logs_provider_present", nonBlank(t.provider)),
    check("api_usage_logs_operation_present", nonBlank(t.operation)),
    check("api_usage_logs_outcome_valid", oneOf(t.outcome, API_USAGE_OUTCOMES)),
    check("api_usage_logs_costs_valid", sql`${t.estimatedCostUsd} >= 0 AND ${t.savedCostUsd} >= 0`),
    check("api_usage_logs_created_at_utc", utcTimestamp(t.createdAt)),
  ],
);

export const workspaceVoiceSettings = sqliteTable(
  "workspace_voice_settings",
  {
    workspaceId: text("workspace_id")
      .primaryKey()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    activePreset: text("active_preset", { enum: STYLE_PRESETS }).notNull().default("direct_founder"),
    ctaStyle: text("cta_style", { enum: CTA_STYLES }).notNull().default("question_only"),
    lowercaseSubject: integer("lowercase_subject", { mode: "boolean" }).notNull().default(true),
    noExclamationMarks: integer("no_exclamation_marks", { mode: "boolean" }).notNull().default(true),
    maxWords: integer("max_words").notNull().default(54),
    maxSentences: integer("max_sentences").notNull().default(3),
    customDirectives: text("custom_directives_json", { mode: "json" }).$type<string[]>().notNull().default([]),
    extraBannedPhrases: text("extra_banned_phrases_json", { mode: "json" }).$type<string[]>().notNull().default([]),
    updatedAt: text("updated_at").notNull(),
  },
  (t) => [
    check("workspace_voice_settings_preset_valid", oneOf(t.activePreset, STYLE_PRESETS)),
    check("workspace_voice_settings_cta_valid", oneOf(t.ctaStyle, CTA_STYLES)),
    check("workspace_voice_settings_max_words", sql`${t.maxWords} BETWEEN 1 AND 75`),
    check("workspace_voice_settings_max_sentences", sql`${t.maxSentences} BETWEEN 1 AND 4`),
    check("workspace_voice_settings_directives_json", sql`json_valid(${t.customDirectives})`),
    check("workspace_voice_settings_banned_json", sql`json_valid(${t.extraBannedPhrases})`),
    check("workspace_voice_settings_updated_at_utc", utcTimestamp(t.updatedAt)),
  ],
);

export const voiceExamples = sqliteTable(
  "voice_examples",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    workspaceId: workspaceIdColumn(),
    kind: text("kind", { enum: VOICE_EXAMPLE_KINDS }).notNull(),
    stylePreset: text("style_preset", { enum: STYLE_PRESETS }).notNull(),
    subject: text("subject").notNull(),
    body: text("body").notNull(),
    reason: text("reason").notNull(),
    sourceDraftId: integer("source_draft_id").references(() => drafts.id, { onDelete: "restrict" }),
    sourceReplyOutcome: text("source_reply_outcome"),
    createdAt: text("created_at").notNull(),
  },
  (t) => [
    index("voice_examples_workspace_kind_idx").on(t.workspaceId, t.kind, t.createdAt),
    uniqueIndex("voice_examples_source_draft_unique").on(t.workspaceId, t.kind, t.sourceDraftId).where(sql`${t.sourceDraftId} IS NOT NULL`),
    check("voice_examples_kind_valid", oneOf(t.kind, VOICE_EXAMPLE_KINDS)),
    check("voice_examples_preset_valid", oneOf(t.stylePreset, STYLE_PRESETS)),
    check("voice_examples_subject_present", nonBlank(t.subject)),
    check("voice_examples_body_present", nonBlank(t.body)),
    check("voice_examples_reason_present", nonBlank(t.reason)),
    check("voice_examples_created_at_utc", utcTimestamp(t.createdAt)),
  ],
);

export const workspaceSendSettings = sqliteTable(
  "workspace_send_settings",
  {
    workspaceId: text("workspace_id")
      .primaryKey()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    autoSendEnabled: integer("auto_send_enabled", { mode: "boolean" }).notNull().default(false),
    timezone: text("timezone").notNull().default("UTC"),
    sendWindowStartHour: integer("send_window_start_hour").notNull().default(9),
    sendWindowEndHour: integer("send_window_end_hour").notNull().default(17),
    weekdaysOnly: integer("weekdays_only", { mode: "boolean" }).notNull().default(true),
    minGapSeconds: integer("min_gap_seconds").notNull().default(180),
    maxSendsPerDay: integer("max_sends_per_day").notNull().default(20),
    bounceBreakerPaused: integer("bounce_breaker_paused", { mode: "boolean" }).notNull().default(false),
    updatedAt: text("updated_at").notNull(),
  },
  (t) => [
    check("workspace_send_settings_start_hour", sql`${t.sendWindowStartHour} BETWEEN 0 AND 23`),
    check("workspace_send_settings_end_hour", sql`${t.sendWindowEndHour} BETWEEN 1 AND 24`),
    check("workspace_send_settings_window_order", sql`${t.sendWindowStartHour} < ${t.sendWindowEndHour}`),
    check("workspace_send_settings_min_gap", sql`${t.minGapSeconds} BETWEEN 0 AND 86400`),
    check("workspace_send_settings_daily_cap", sql`${t.maxSendsPerDay} BETWEEN 1 AND 100`),
    check("workspace_send_settings_timezone_present", nonBlank(t.timezone)),
    check("workspace_send_settings_updated_at_utc", utcTimestamp(t.updatedAt)),
  ],
);

export const sequences = sqliteTable(
  "sequences",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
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
    approvedAt: text("approved_at").notNull(),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
    senderInboxId: integer("sender_inbox_id"),
  },
  (t) => [
    uniqueIndex("sequences_draft_unique").on(t.draftId),
    index("sequences_workspace_status_idx").on(t.workspaceId, t.status),
    index("sequences_person_idx").on(t.workspaceId, t.personId),
    check("sequences_status_valid", oneOf(t.status, SEQUENCE_STATUSES)),
    check(
      "sequences_approver_named",
      sql`length(trim(${t.approverName})) >= 2 AND lower(trim(${t.approverName})) NOT IN (${sql.raw(NON_HUMAN_APPROVERS.map((n) => `'${n}'`).join(", "))})`,
    ),
    check("sequences_approved_at_utc", utcTimestamp(t.approvedAt)),
    check("sequences_created_at_utc", utcTimestamp(t.createdAt)),
    check("sequences_updated_at_utc", utcTimestamp(t.updatedAt)),
  ],
);

export const sequenceSteps = sqliteTable(
  "sequence_steps",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    sequenceId: integer("sequence_id")
      .notNull()
      .references(() => sequences.id, { onDelete: "restrict" }),
    workspaceId: workspaceIdColumn(),
    stepNumber: integer("step_number").notNull(),
    delayDays: integer("delay_days").notNull(),
    subject: text("subject").notNull(),
    body: text("body").notNull(),
    scheduledFor: text("scheduled_for").notNull(),
    status: text("status", { enum: SEQUENCE_STEP_STATUSES }).notNull(),
    sendId: integer("send_id").references(() => sends.id, { onDelete: "restrict" }),
    sentAt: text("sent_at"),
    createdAt: text("created_at").notNull(),
  },
  (t) => [
    uniqueIndex("sequence_steps_sequence_number_unique").on(t.sequenceId, t.stepNumber),
    index("sequence_steps_due_idx").on(t.workspaceId, t.status, t.scheduledFor),
    check("sequence_steps_number_valid", sql`${t.stepNumber} IN (1, 2, 3)`),
    check("sequence_steps_delay_valid", sql`${t.delayDays} BETWEEN 0 AND 30`),
    check("sequence_steps_subject_present", nonBlank(t.subject)),
    check("sequence_steps_body_present", nonBlank(t.body)),
    check("sequence_steps_status_valid", oneOf(t.status, SEQUENCE_STEP_STATUSES)),
    check("sequence_steps_scheduled_for_utc", utcTimestamp(t.scheduledFor)),
    check("sequence_steps_sent_at_utc", sql`${t.sentAt} IS NULL OR ${utcTimestamp(t.sentAt)}`),
    check("sequence_steps_created_at_utc", utcTimestamp(t.createdAt)),
  ],
);

export const senderInboxes = sqliteTable(
  "sender_inboxes",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    workspaceId: workspaceIdColumn(),
    email: text("email").notNull(),
    domain: text("domain").notNull(),
    displayName: text("display_name").notNull(),
    providerKind: text("provider_kind", { enum: SENDER_PROVIDER_KINDS }).notNull(),
    status: text("status", { enum: SENDER_INBOX_STATUSES }).notNull(),
    warmupStartedAt: text("warmup_started_at"),
    baseDailyCap: integer("base_daily_cap").notNull().default(5),
    rampStepPerDay: integer("ramp_step_per_day").notNull().default(3),
    maxDailyCap: integer("max_daily_cap").notNull().default(20),
    sendsTotal: integer("sends_total").notNull().default(0),
    hardBouncesTotal: integer("hard_bounces_total").notNull().default(0),
    lastSentAt: text("last_sent_at"),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (t) => [
    uniqueIndex("sender_inboxes_workspace_email_unique").on(t.workspaceId, t.email),
    index("sender_inboxes_workspace_status_idx").on(t.workspaceId, t.status),
    check("sender_inboxes_email_normalized", sql`${t.email} = lower(trim(${t.email})) AND ${t.email} LIKE '_%@_%._%'`),
    check("sender_inboxes_domain_normalized", sql`${t.domain} = lower(${t.domain}) AND ${t.domain} LIKE '_%._%' AND ${t.domain} NOT LIKE 'www.%'`),
    check("sender_inboxes_display_name_present", nonBlank(t.displayName)),
    check("sender_inboxes_provider_valid", oneOf(t.providerKind, SENDER_PROVIDER_KINDS)),
    check("sender_inboxes_status_valid", oneOf(t.status, SENDER_INBOX_STATUSES)),
    check(
      "sender_inboxes_caps_valid",
      sql`${t.baseDailyCap} BETWEEN 1 AND 100 AND ${t.rampStepPerDay} BETWEEN 0 AND 100 AND ${t.maxDailyCap} BETWEEN 1 AND 100 AND ${t.baseDailyCap} <= ${t.maxDailyCap}`,
    ),
    check("sender_inboxes_counts_valid", sql`${t.sendsTotal} >= 0 AND ${t.hardBouncesTotal} >= 0 AND ${t.hardBouncesTotal} <= ${t.sendsTotal}`),
    check("sender_inboxes_warmup_utc", sql`${t.warmupStartedAt} IS NULL OR ${utcTimestamp(t.warmupStartedAt)}`),
    check("sender_inboxes_last_sent_utc", sql`${t.lastSentAt} IS NULL OR ${utcTimestamp(t.lastSentAt)}`),
    check("sender_inboxes_created_at_utc", utcTimestamp(t.createdAt)),
    check("sender_inboxes_updated_at_utc", utcTimestamp(t.updatedAt)),
  ],
);

export const domainHealthChecks = sqliteTable(
  "domain_health_checks",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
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
    recommendationsJson: text("recommendations_json", { mode: "json" }).$type<string[]>().notNull(),
    checkedAt: text("checked_at").notNull(),
  },
  (t) => [
    index("domain_health_checks_workspace_domain_idx").on(t.workspaceId, t.domain, t.checkedAt),
    check("domain_health_checks_domain_normalized", sql`${t.domain} = lower(${t.domain}) AND ${t.domain} LIKE '_%._%' AND ${t.domain} NOT LIKE 'www.%'`),
    check("domain_health_checks_spf_status_valid", oneOf(t.spfStatus, DNS_CHECK_STATUSES)),
    check("domain_health_checks_dmarc_status_valid", oneOf(t.dmarcStatus, DNS_CHECK_STATUSES)),
    check("domain_health_checks_dkim_status_valid", oneOf(t.dkimStatus, DNS_CHECK_STATUSES)),
    check("domain_health_checks_overall_valid", oneOf(t.overallStatus, DOMAIN_HEALTH_STATUSES)),
    check("domain_health_checks_score_valid", sql`${t.score} BETWEEN 0 AND 100`),
    check("domain_health_checks_recommendations_json", sql`json_valid(${t.recommendationsJson})`),
    check("domain_health_checks_checked_at_utc", utcTimestamp(t.checkedAt)),
  ],
);

export const crmSyncLinks = sqliteTable(
  "crm_sync_links",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    workspaceId: workspaceIdColumn(),
    provider: text("provider", { enum: CRM_SYNC_PROVIDERS }).notNull(),
    entityType: text("entity_type", { enum: CRM_SYNC_ENTITY_TYPES }).notNull(),
    localId: integer("local_id").notNull(),
    remoteId: text("remote_id").notNull(),
    remoteStage: text("remote_stage"),
    status: text("status", { enum: CRM_SYNC_STATUSES }).notNull(),
    lastError: text("last_error"),
    lastSyncedAt: text("last_synced_at").notNull(),
    createdAt: text("created_at").notNull(),
  },
  (t) => [
    uniqueIndex("crm_sync_links_unique").on(t.workspaceId, t.provider, t.entityType, t.localId),
    index("crm_sync_links_workspace_idx").on(t.workspaceId, t.provider, t.entityType),
    check("crm_sync_links_provider_valid", oneOf(t.provider, CRM_SYNC_PROVIDERS)),
    check("crm_sync_links_entity_valid", oneOf(t.entityType, CRM_SYNC_ENTITY_TYPES)),
    check("crm_sync_links_local_id_valid", sql`${t.localId} >= 1`),
    check("crm_sync_links_remote_id_present", nonBlank(t.remoteId)),
    check("crm_sync_links_status_valid", oneOf(t.status, CRM_SYNC_STATUSES)),
    check("crm_sync_links_error_consistent", sql`${t.status} <> 'error' OR (${t.lastError} IS NOT NULL AND ${nonBlank(t.lastError)})`),
    check("crm_sync_links_last_synced_utc", utcTimestamp(t.lastSyncedAt)),
    check("crm_sync_links_created_at_utc", utcTimestamp(t.createdAt)),
  ],
);

export const users = sqliteTable(
  "users",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    email: text("email").notNull(),
    name: text("name").notNull(),
    passwordHash: text("password_hash").notNull(),
    createdAt: text("created_at").notNull(),
  },
  (t) => [
    uniqueIndex("users_email_unique").on(t.email),
    check("users_email_lower", sql`${t.email} = lower(${t.email})`),
    check("users_email_present", nonBlank(t.email)),
    check("users_name_present", nonBlank(t.name)),
    check("users_password_hash_present", nonBlank(t.passwordHash)),
    check("users_created_at_utc", utcTimestamp(t.createdAt)),
  ],
);

export const workspacePlans = sqliteTable(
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
    allowLiveSend: integer("allow_live_send", { mode: "boolean" }).notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (t) => [
    check("workspace_plans_tier_valid", oneOf(t.planTier, PLAN_TIERS)),
    check("workspace_plans_status_valid", oneOf(t.status, PLAN_STATUSES)),
    check("workspace_plans_enrichment_limit", sql`${t.monthlyEnrichmentLimit} >= 0`),
    check("workspace_plans_draft_limit", sql`${t.monthlyDraftLimit} >= 0`),
    check("workspace_plans_send_limit", sql`${t.monthlySendLimit} >= 0`),
    check("workspace_plans_updated_at_utc", utcTimestamp(t.updatedAt)),
  ],
);

export const workspaceMembers = sqliteTable(
  "workspace_members",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "restrict" }),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    role: text("role", { enum: WORKSPACE_ROLES }).notNull(),
    createdAt: text("created_at").notNull(),
  },
  (t) => [
    uniqueIndex("workspace_members_unique").on(t.workspaceId, t.userId),
    index("workspace_members_user_idx").on(t.userId),
    check("workspace_members_role_valid", oneOf(t.role, WORKSPACE_ROLES)),
    check("workspace_members_created_at_utc", utcTimestamp(t.createdAt)),
  ],
);

export const sessions = sqliteTable(
  "sessions",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    tokenHash: text("token_hash").notNull(),
    activeWorkspaceId: text("active_workspace_id").references(() => workspaces.id, { onDelete: "restrict" }),
    expiresAt: text("expires_at").notNull(),
    createdAt: text("created_at").notNull(),
  },
  (t) => [
    uniqueIndex("sessions_token_hash_unique").on(t.tokenHash),
    index("sessions_user_idx").on(t.userId),
    check("sessions_token_hash_present", sql`length(trim(${t.tokenHash})) = 64`),
    check("sessions_expires_at_utc", utcTimestamp(t.expiresAt)),
    check("sessions_created_at_utc", utcTimestamp(t.createdAt)),
  ],
);

export const BRAIN_DOCUMENT_FILENAMES = ["icp.md", "signals.md", "personas.md", "proof.md", "voice.md", "suppression.md"] as const;
export type BrainDocumentFilename = (typeof BRAIN_DOCUMENT_FILENAMES)[number];

export const brainDocuments = sqliteTable(
  "brain_documents",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    workspaceId: workspaceIdColumn(),
    filename: text("filename", { enum: BRAIN_DOCUMENT_FILENAMES }).notNull(),
    content: text("content").notNull(),
    version: integer("version").notNull().default(1),
    updatedBy: text("updated_by").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (t) => [
    uniqueIndex("brain_documents_workspace_filename_unique").on(t.workspaceId, t.filename),
    index("brain_documents_workspace_idx").on(t.workspaceId),
    check("brain_documents_filename_valid", oneOf(t.filename, BRAIN_DOCUMENT_FILENAMES)),
    check("brain_documents_content_present", sql`length(${t.content}) > 0`),
    check("brain_documents_version_valid", sql`${t.version} >= 1`),
    check("brain_documents_updated_by_present", nonBlank(t.updatedBy)),
    check("brain_documents_updated_at_utc", utcTimestamp(t.updatedAt)),
  ],
);

export const brainDocumentRevisions = sqliteTable(
  "brain_document_revisions",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    workspaceId: workspaceIdColumn(),
    filename: text("filename", { enum: BRAIN_DOCUMENT_FILENAMES }).notNull(),
    version: integer("version").notNull(),
    content: text("content").notNull(),
    diffSummary: text("diff_summary").notNull(),
    updatedBy: text("updated_by").notNull(),
    createdAt: text("created_at").notNull(),
  },
  (t) => [
    uniqueIndex("brain_document_revisions_unique").on(t.workspaceId, t.filename, t.version),
    index("brain_document_revisions_workspace_idx").on(t.workspaceId, t.filename, t.createdAt),
    check("brain_document_revisions_filename_valid", oneOf(t.filename, BRAIN_DOCUMENT_FILENAMES)),
    check("brain_document_revisions_version_valid", sql`${t.version} >= 1`),
    check("brain_document_revisions_content_present", sql`length(${t.content}) > 0`),
    check("brain_document_revisions_diff_present", nonBlank(t.diffSummary)),
    check("brain_document_revisions_updated_by_present", nonBlank(t.updatedBy)),
    check("brain_document_revisions_created_at_utc", utcTimestamp(t.createdAt)),
  ],
);

export const events = sqliteTable(
  "events",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    workspaceId: workspaceIdColumn(),
    timestamp: text("timestamp").notNull(),
    runId: integer("run_id").references(() => runs.id, { onDelete: "restrict" }),
    entityType: text("entity_type", { enum: ENTITY_TYPES }).notNull(),
    entityId: integer("entity_id"),
    action: text("action").notNull(),
    outcome: text("outcome", { enum: OUTCOMES }).notNull(),
    actor: text("actor").notNull(),
    details: text("details", { mode: "json" }).$type<Record<string, unknown>>().notNull(),
  },
  (t) => [
    index("events_outcome_idx").on(t.outcome),
    index("events_run_idx").on(t.runId),
    index("events_entity_idx").on(t.entityType, t.entityId),
    index("events_workspace_idx").on(t.workspaceId),
    check("events_timestamp_utc", utcTimestamp(t.timestamp)),
    check("events_entity_type_valid", oneOf(t.entityType, ENTITY_TYPES)),
    check("events_outcome_valid", oneOf(t.outcome, OUTCOMES)),
    check("events_action_present", nonBlank(t.action)),
    check("events_actor_present", nonBlank(t.actor)),
    check("events_details_json", sql`json_valid(${t.details})`),
  ],
);

export type Workspace = typeof workspaces.$inferSelect;
export type Account = typeof accounts.$inferSelect;
export type Person = typeof people.$inferSelect;
export type Signal = typeof signals.$inferSelect;
export type OutreachOpportunity = typeof outreachOpportunities.$inferSelect;
export type Suppression = typeof suppression.$inferSelect;
export type Run = typeof runs.$inferSelect;
export type ProviderRawLog = typeof providerRawLogs.$inferSelect;
export type EnrichmentAttempt = typeof enrichmentAttempts.$inferSelect;
export type Draft = typeof drafts.$inferSelect;
export type Approval = typeof approvals.$inferSelect;
export type Send = typeof sends.$inferSelect;
export type Reply = typeof replies.$inferSelect;
export type WebhookDelivery = typeof webhookDeliveries.$inferSelect;
export type WeeklyMetrics = typeof weeklyMetrics.$inferSelect;
export type InboundLead = typeof inboundLeads.$inferSelect;
export type EnrichmentCacheRow = typeof enrichmentCache.$inferSelect;
export type WorkspaceSecretRow = typeof workspaceSecrets.$inferSelect;
export type ApiUsageLog = typeof apiUsageLogs.$inferSelect;
export type WorkspaceVoiceSettingsRow = typeof workspaceVoiceSettings.$inferSelect;
export type VoiceExampleRow = typeof voiceExamples.$inferSelect;
export type WorkspaceSendSettingsRow = typeof workspaceSendSettings.$inferSelect;
export type Sequence = typeof sequences.$inferSelect;
export type SequenceStep = typeof sequenceSteps.$inferSelect;
export type SenderInbox = typeof senderInboxes.$inferSelect;
export type DomainHealthCheck = typeof domainHealthChecks.$inferSelect;
export type CrmSyncLink = typeof crmSyncLinks.$inferSelect;
export type User = typeof users.$inferSelect;
export type Session = typeof sessions.$inferSelect;
export type WorkspaceMember = typeof workspaceMembers.$inferSelect;
export type WorkspacePlan = typeof workspacePlans.$inferSelect;
export type BrainDocument = typeof brainDocuments.$inferSelect;
export type BrainDocumentRevision = typeof brainDocumentRevisions.$inferSelect;
export type EventLogEntry = typeof events.$inferSelect;
