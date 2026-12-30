import { z } from "zod";
import {
  ACCOUNT_STATUSES,
  ATTEMPT_STATUSES,
  ENRICHMENT_STAGES,
  EMAIL_VERIFICATION_STATUSES,
  EVIDENCE_KINDS,
  PROVIDER_OPERATIONS,
  QUALIFICATION_STATUSES,
  LIMITS,
  NO_LINK_NO_SIGNAL,
  OUTCOMES,
  RUN_KINDS,
  SUPPRESSION_TYPES,
} from "./constants";
import {
  normalizeDate,
  normalizeDomain,
  normalizeEmail,
  normalizeProfileUrl,
  normalizeSignalType,
  normalizeTimestamp,
  normalizeUrl,
} from "./normalize";

const optionalString = z
  .string()
  .nullish()
  .transform((value) => (value && value.trim() !== "" ? value.trim() : null));

const requiredText = (label: string, max: number) =>
  z
    .string({ error: `${label} is required` })
    .trim()
    .min(1, `${label} is required`)
    .max(max, `${label} is longer than ${max} characters`);

const optionalText = (label: string, max: number) =>
  optionalString.pipe(z.string().max(max, `${label} is longer than ${max} characters`).nullable());

function normalized(fn: (value: string) => string | null, message: string) {
  return z.string({ error: message }).transform((value, ctx) => {
    const result = fn(value);
    if (result === null) {
      ctx.addIssue({ code: "custom", message });
      return z.NEVER;
    }
    return result;
  });
}

const optionalNormalized = (fn: (value: string) => string | null, message: string) =>
  optionalString.pipe(normalized(fn, message).nullable());

export const idSchema = z.number().int().positive();
export const actorSchema = requiredText("actor", LIMITS.actorMax);
export const domainSchema = normalized(normalizeDomain, "invalid domain");
export const urlSchema = normalized(normalizeUrl, "source_url must be a valid http(s) URL");
export const dateSchema = normalized((v) => normalizeDate(v), "source_date must be a valid date (YYYY-MM-DD)");

export const accountInputSchema = z.object({
  name: requiredText("name", LIMITS.nameMax),
  website: domainSchema,
  segment: optionalText("segment", LIMITS.segmentMax),
  sourceUrl: urlSchema,
  sourceDate: dateSchema,
  icpFitScore: z.number().int().min(0).max(100).nullish(),
  icpFitReasoning: optionalText("icp_fit_reasoning", LIMITS.descriptionMax),
  rawLogId: idSchema.nullish(),
});
export type AccountInput = z.input<typeof accountInputSchema>;

export const accountUpdateSchema = z.object({
  id: idSchema,
  name: optionalText("name", LIMITS.nameMax),
  segment: optionalText("segment", LIMITS.segmentMax),
  status: z.enum(ACCOUNT_STATUSES).optional(),
});
export type AccountUpdateInput = z.input<typeof accountUpdateSchema>;

export const personInputSchema = z
  .object({
    accountId: idSchema,
    name: requiredText("name", LIMITS.nameMax),
    title: optionalText("title", LIMITS.nameMax),
    profileUrl: optionalNormalized(normalizeProfileUrl, "profile_url must be a valid http(s) URL"),
    email: optionalNormalized(normalizeEmail, "invalid email"),
    emailVerificationStatus: z.enum(EMAIL_VERIFICATION_STATUSES).default("unchecked"),
    verifiedAt: optionalNormalized(normalizeTimestamp, "verified_at must be an ISO timestamp"),
    sourceUrl: urlSchema,
    checkedAt: optionalNormalized(normalizeTimestamp, "checked_at must be an ISO timestamp"),
  })
  .superRefine((person, ctx) => {
    if (!person.email && person.emailVerificationStatus !== "unchecked") {
      ctx.addIssue({ code: "custom", message: "verification status requires an email" });
    }
    if (person.emailVerificationStatus === "unchecked" && person.verifiedAt) {
      ctx.addIssue({ code: "custom", message: "verified_at requires a verification result" });
    }
  });
export type PersonInput = z.input<typeof personInputSchema>;

export const signalEvidenceSchema = z.object({
  sourceUrl: normalized(normalizeUrl, NO_LINK_NO_SIGNAL),
  signalDate: normalized((v) => normalizeDate(v), NO_LINK_NO_SIGNAL),
});

export const signalInputSchema = z.object({
  accountId: idSchema,
  signalType: requiredText("signal_type", LIMITS.signalTypeMax)
    .transform(normalizeSignalType)
    .pipe(z.string().regex(/^[a-z0-9_]+$/, "signal_type may only contain letters, digits and underscores")),
  description: requiredText("description", LIMITS.descriptionMax),
  evidenceKind: z.enum(EVIDENCE_KINDS).nullish(),
  rawLogId: idSchema.nullish(),
  score: z
    .object({
      fit: z.number().int().min(0).max(40),
      timing: z.number().int().min(0).max(25),
      strength: z.number().int().min(0).max(20),
      source: z.number().int().min(0).max(15),
      total: z.number().int().min(0).max(100),
      whyNow: requiredText("why_now", LIMITS.urlMax + 300),
    })
    .refine((s) => s.total === s.fit + s.timing + s.strength + s.source, "score total does not add up")
    .nullish(),
});
export type SignalInput = z.input<typeof signalInputSchema> & {
  sourceUrl?: string | null;
  signalDate?: string | null;
};

export const opportunityInputSchema = z.object({
  personId: idSchema,
  signalId: idSchema,
  sourceUrl: urlSchema,
});
export type OpportunityInput = z.input<typeof opportunityInputSchema>;

export const suppressionInputSchema = z
  .object({
    type: z.enum(SUPPRESSION_TYPES, { error: "type must be domain or email" }),
    value: z.string({ error: "value is required" }),
    reason: requiredText("reason", LIMITS.reasonMax),
    addedBy: requiredText("added_by", LIMITS.actorMax),
  })
  .transform((entry, ctx) => {
    const value = entry.type === "domain" ? normalizeDomain(entry.value) : normalizeEmail(entry.value);
    if (!value) {
      ctx.addIssue({ code: "custom", message: `invalid ${entry.type}` });
      return z.NEVER;
    }
    return { ...entry, value };
  });
export type SuppressionInput = z.input<typeof suppressionInputSchema>;

export const runKindSchema = z.enum(RUN_KINDS);

const count = z.number().int().nonnegative();
export const runFinishSchema = z.object({
  id: idSchema,
  status: z.enum(["completed", "failed"]),
  createdCount: count,
  duplicateCount: count,
  rejectedCount: count,
  suppressedCount: count,
  error: z.string().max(500).optional(),
});
export type RunFinishInput = z.input<typeof runFinishSchema>;

export const eventQuerySchema = z.object({
  outcome: z.enum(OUTCOMES).optional(),
  runId: idSchema.optional(),
  limit: z.number().int().min(1).max(LIMITS.timelineMax).default(100),
});
export type EventQuery = z.input<typeof eventQuerySchema>;

export const accountQuerySchema = z.object({
  search: z.string().trim().max(LIMITS.nameMax).optional(),
});

export const rawLogInputSchema = z.object({
  provider: requiredText("provider", 50),
  endpoint: requiredText("endpoint", 200),
  operation: z.enum(PROVIDER_OPERATIONS),
  queryOrDomain: requiredText("query_or_domain", 500),
  requestSummary: z.record(z.string(), z.unknown()),
  response: z.unknown(),
  httpStatus: z.number().int().min(100).max(599).nullable(),
});
export type RawLogInput = z.input<typeof rawLogInputSchema>;

export const attemptInputSchema = z.object({
  accountId: idSchema,
  personId: idSchema.nullable(),
  stage: z.enum(ENRICHMENT_STAGES),
  providerName: requiredText("provider_name", 50),
  status: z.enum(ATTEMPT_STATUSES),
  resultSummary: requiredText("result_summary", 500),
  verdict: z.enum(EMAIL_VERIFICATION_STATUSES).nullish(),
  rawResponse: z.unknown().optional(),
});
export type AttemptInput = z.input<typeof attemptInputSchema>;

export const personEmailSchema = z.object({
  personId: idSchema,
  email: normalized(normalizeEmail, "invalid email"),
  emailSource: requiredText("email_source", 50),
  emailFoundAt: normalized(normalizeTimestamp, "email_found_at must be an ISO timestamp"),
  status: z.enum(["valid", "catch_all", "invalid", "unknown"]),
});
export type PersonEmailInput = z.input<typeof personEmailSchema>;

export const personSourceSchema = z.object({
  personId: idSchema,
  sourceUrl: urlSchema,
  checkedAt: normalized(normalizeTimestamp, "checked_at must be an ISO timestamp"),
  title: optionalText("title", LIMITS.nameMax),
  profileUrl: optionalNormalized(normalizeProfileUrl, "profile_url must be a valid http(s) URL"),
});
export type PersonSourceInput = z.input<typeof personSourceSchema>;

export const qualificationInputSchema = z
  .object({
    accountId: idSchema,
    status: z.enum(QUALIFICATION_STATUSES),
    score: z.number().int().min(0).max(100).nullable(),
    reasons: z.array(requiredText("reason", 500)).min(1).max(50),
  })
  .refine((q) => q.status !== "shortlisted" || q.score !== null, "shortlisted account needs a score");
export type QualificationInput = z.input<typeof qualificationInputSchema>;

export function describeIssues(error: z.ZodError): string {
  return [...new Set(error.issues.map((issue) => issue.message))].join("; ");
}
