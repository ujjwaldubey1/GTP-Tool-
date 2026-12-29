import { sql, type SQL } from "drizzle-orm";
import {
  check,
  index,
  integer,
  sqliteTable,
  text,
  uniqueIndex,
  type AnySQLiteColumn,
} from "drizzle-orm/sqlite-core";
import {
  ACCOUNT_STATUSES,
  ATTEMPT_STATUSES,
  ENRICHMENT_STAGES,
  EMAIL_VERIFICATION_STATUSES,
  ENTITY_TYPES,
  EVIDENCE_KINDS,
  OPPORTUNITY_STATUSES,
  PROVIDER_OPERATIONS,
  OUTCOMES,
  RUN_KINDS,
  RUN_STATUSES,
  SUPPRESSION_TYPES,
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

export const accounts = sqliteTable(
  "accounts",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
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
  },
  (t) => [
    uniqueIndex("accounts_domain_unique").on(t.domain),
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
    uniqueIndex("people_person_key_unique").on(t.personKey),
    uniqueIndex("people_account_profile_unique").on(t.accountId, t.profileUrl),
    uniqueIndex("people_account_name_unique").on(t.accountId, sql`lower(trim(${t.name}))`),
    uniqueIndex("people_email_unique").on(t.email),
    uniqueIndex("people_profile_url_unique").on(t.profileUrl),
    index("people_account_idx").on(t.accountId),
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
    uniqueIndex("signals_signal_key_unique").on(t.signalKey),
    uniqueIndex("signals_dedupe_unique").on(t.accountId, t.sourceUrl, t.signalType),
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
    check("outreach_opportunities_source_url_valid", httpUrl(t.sourceUrl)),
    check("outreach_opportunities_status_valid", oneOf(t.status, OPPORTUNITY_STATUSES)),
    check("outreach_opportunities_created_at_utc", utcTimestamp(t.createdAt)),
  ],
);

export const suppression = sqliteTable(
  "suppression",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    type: text("type", { enum: SUPPRESSION_TYPES }).notNull(),
    value: text("value").notNull(),
    reason: text("reason").notNull(),
    addedBy: text("added_by").notNull(),
    createdAt: text("created_at").notNull(),
  },
  (t) => [
    uniqueIndex("suppression_type_value_unique").on(t.type, t.value),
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
  ],
);

export const providerRawLogs = sqliteTable(
  "provider_raw_logs",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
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

export const events = sqliteTable(
  "events",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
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
    check("events_timestamp_utc", utcTimestamp(t.timestamp)),
    check("events_entity_type_valid", oneOf(t.entityType, ENTITY_TYPES)),
    check("events_outcome_valid", oneOf(t.outcome, OUTCOMES)),
    check("events_action_present", nonBlank(t.action)),
    check("events_actor_present", nonBlank(t.actor)),
    check("events_details_json", sql`json_valid(${t.details})`),
  ],
);

export type Account = typeof accounts.$inferSelect;
export type Person = typeof people.$inferSelect;
export type Signal = typeof signals.$inferSelect;
export type OutreachOpportunity = typeof outreachOpportunities.$inferSelect;
export type Suppression = typeof suppression.$inferSelect;
export type Run = typeof runs.$inferSelect;
export type ProviderRawLog = typeof providerRawLogs.$inferSelect;
export type EnrichmentAttempt = typeof enrichmentAttempts.$inferSelect;
export type EventLogEntry = typeof events.$inferSelect;
