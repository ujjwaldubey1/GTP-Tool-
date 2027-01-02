import { and, count, desc, eq, inArray, ne, or, sql } from "drizzle-orm";
import type { ResearchBrief, ValidatorCheck } from "../drafting/types";
import {
  evaluateContactability,
  getContactability,
  type ContactabilityResult,
  type ContactDecision,
} from "../domain/contactability";
import {
  NO_LINK_NO_SIGNAL,
  type EntityType,
  type Outcome,
  type RunKind,
} from "../domain/constants";
import {
  domainAndParents,
  emailDomain,
  normalizeDomain,
  normalizeEmail,
  normalizeNameKey,
  nowUtc,
  redact,
} from "../domain/normalize";
import {
  accountInputSchema,
  accountQuerySchema,
  accountUpdateSchema,
  actorSchema,
  attemptInputSchema,
  personEmailSchema,
  qualificationInputSchema,
  type QualificationInput,
  personSourceSchema,
  type PersonSourceInput,
  type AttemptInput,
  type PersonEmailInput,
  describeIssues,
  eventQuerySchema,
  idSchema,
  opportunityInputSchema,
  personInputSchema,
  rawLogInputSchema,
  runFinishSchema,
  runKindSchema,
  signalEvidenceSchema,
  signalInputSchema,
  suppressionInputSchema,
  type AccountInput,
  type AccountUpdateInput,
  type EventQuery,
  type OpportunityInput,
  type PersonInput,
  type RawLogInput,
  type RunFinishInput,
  type SignalInput,
  type SuppressionInput,
} from "../domain/validation";
import { getActiveWorkspaceId, runWithWorkspace } from "../workspace/context";
import type { Connection, Db, Tx } from "./client";
import { createCostsRepository } from "./costs";
import { createVoiceRepository } from "./voice";
import { createInboundRepository } from "./inbound";
import { createProductionRepository } from "./production";
import { createOutboundRepository } from "./outbound";
import { cancelActiveSequences } from "./sequence-cancel";
import { createSequencesRepository } from "./sequences";
import { createDeliverabilityRepository } from "./deliverability";
import { createCrmRepository } from "./crm";
import { createAuthRepository } from "./auth";
import { createBrainRepository } from "./brain";
import {
  accounts,
  drafts,
  enrichmentAttempts,
  events,
  outreachOpportunities,
  people,
  providerRawLogs,
  runs,
  signals,
  suppression,
  workspaceState,
  workspaces,
  type Account,
  type Draft,
  type EnrichmentAttempt,
  type EventLogEntry,
  type OutreachOpportunity,
  type Person,
  type ProviderRawLog,
  type Run,
  type Signal,
  type Suppression,
  type Workspace,
} from "./schema";

export type Context = { actor: string; runId?: number | null };

export type MutationResult<T> =
  | { outcome: "created" | "updated" | "held"; record: T; reason: string }
  | { outcome: "duplicate"; record: T; reason: string }
  | { outcome: "suppressed" | "rejected"; record: null; reason: string };

export type DraftInput = {
  accountId: number;
  personId: number | null;
  signalId: number | null;
  status: Draft["status"];
  subject?: string | null;
  body?: string | null;
  wordCount?: number | null;
  sentenceCount?: number | null;
  citedSignalUrl?: string | null;
  citedProofUrl?: string | null;
  researchBrief?: ResearchBrief | null;
  validatorChecks?: ValidatorCheck[] | null;
  dropReason?: string | null;
  providerName: string;
  modelName: string;
  stylePreset?: Draft["stylePreset"];
  outcome: Outcome;
  details?: Record<string, unknown>;
};

type EventInput = {
  entityType: EntityType;
  entityId?: number | null;
  action: string;
  outcome: Outcome;
  details?: Record<string, unknown>;
  runId?: number;
};

type Reader = Db | Tx;

function asRecord(input: unknown): Record<string, unknown> {
  return input && typeof input === "object" ? (input as Record<string, unknown>) : {};
}

function stringField(input: unknown, key: string): string | null {
  const value = asRecord(input)[key];
  return typeof value === "string" ? value : null;
}

function idField(input: unknown, key: string): number | null {
  const parsed = idSchema.safeParse(asRecord(input)[key]);
  return parsed.success ? parsed.data : null;
}

function errorMessage(error: unknown): string {
  if (error instanceof Error) {
    const cause = error.cause instanceof Error ? error.cause.message : null;
    // Drizzle wraps driver errors and includes bound params in its own message.
    return cause ?? error.message.split("\nparams:")[0];
  }
  return String(error);
}

export function createRepository(connection: Connection) {
  const { db } = connection;
  const ws = () => getActiveWorkspaceId();

  function writeEvent(target: Reader, ctx: Context, event: EventInput): EventLogEntry {
    return target
      .insert(events)
      .values({
        workspaceId: ws(),
        timestamp: nowUtc(),
        runId: event.runId ?? ctx.runId ?? null,
        entityType: event.entityType,
        entityId: event.entityId ?? null,
        action: event.action,
        outcome: event.outcome,
        actor: ctx.actor,
        details: redact(event.details ?? {}) as Record<string, unknown>,
      })
      .returning()
      .get();
  }

  function logFailure(ctx: Context, entityType: EntityType, action: string, error: unknown) {
    const actor = actorSchema.safeParse(ctx?.actor);
    const runId = idSchema.safeParse(ctx?.runId);
    try {
      const runExists =
        runId.success && db.select({ id: runs.id }).from(runs).where(and(eq(runs.id, runId.data), eq(runs.workspaceId, ws()))).get();
      writeEvent(
        db,
        { actor: actor.success ? actor.data : "unknown", runId: runExists ? runId.data : null },
        {
          entityType,
          action,
          outcome: "failed",
          details: { reason: errorMessage(error) },
        },
      );
    } catch (logError) {
      console.error("Could not record failure event", redact(errorMessage(logError)));
    }
  }

  /** Runs a mutation and its event in one transaction; failures get their own event. */
  function mutate<T>(
    ctx: Context,
    entityType: EntityType,
    action: string,
    body: (tx: Tx, log: (event: Omit<EventInput, "entityType" | "action">) => void) => T,
  ): T {
    try {
      const safeCtx: Context = {
        actor: actorSchema.parse(ctx.actor),
        runId: ctx.runId == null ? null : idSchema.parse(ctx.runId),
      };
      return db.transaction(
        (tx) => {
          let logged = false;
          const result = body(tx, (event) => {
            writeEvent(tx, safeCtx, { ...event, entityType, action });
            logged = true;
          });
          if (!logged) throw new Error(`${action} did not write an event`);
          return result;
        },
        { behavior: "immediate" },
      );
    } catch (error) {
      logFailure(ctx, entityType, action, error);
      throw error;
    }
  }

  type Log = (event: Omit<EventInput, "entityType" | "action">) => void;

  function finish<T>(
    log: Log,
    outcome: MutationResult<T>["outcome"],
    record: (T & { id: number }) | null,
    reason: string,
    details: Record<string, unknown> = {},
    entityId?: number | null,
  ): MutationResult<T> {
    log({ outcome, entityId: entityId ?? record?.id ?? null, details: { reason, ...details } });
    return { outcome, record, reason } as MutationResult<T>;
  }

  function findDomainSuppression(target: Reader, domain: string): Suppression | null {
    return (
      target
        .select()
        .from(suppression)
        .where(and(eq(suppression.workspaceId, ws()), eq(suppression.type, "domain"), inArray(suppression.value, domainAndParents(domain))))
        .get() ?? null
    );
  }

  function findEmailSuppression(target: Reader, email: string): Suppression | null {
    return (
      target
        .select()
        .from(suppression)
        .where(and(eq(suppression.workspaceId, ws()), eq(suppression.type, "email"), eq(suppression.value, email)))
        .get() ?? findDomainSuppression(target, emailDomain(email))
    );
  }

  function findPersonSuppression(
    target: Reader,
    account: Account,
    email: string | null,
  ): Suppression | null {
    return (
      findDomainSuppression(target, account.domain) ??
      (email ? findEmailSuppression(target, email) : null)
    );
  }

  function suppressedReason(entry: Suppression) {
    return `suppressed ${entry.type} ${entry.value}: ${entry.reason}`;
  }

  function accountById(target: Reader, id: number | null): Account | null {
    if (id === null) return null;
    return target.select().from(accounts).where(and(eq(accounts.id, id), eq(accounts.workspaceId, ws()))).get() ?? null;
  }

  function personById(target: Reader, id: number | null): Person | null {
    if (id === null) return null;
    return target.select().from(people).where(and(eq(people.id, id), eq(people.workspaceId, ws()))).get() ?? null;
  }

  function signalById(target: Reader, id: number | null): Signal | null {
    if (id === null) return null;
    return target.select().from(signals).where(and(eq(signals.id, id), eq(signals.workspaceId, ws()))).get() ?? null;
  }

  // ---------- accounts ----------

  function createAccount(
    input: AccountInput,
    ctx: Context,
    meta: Record<string, unknown> = {},
  ): MutationResult<Account> {
    return mutate(ctx, "account", "account.create", (tx, log) => {
      const website = stringField(input, "website");
      const domain = normalizeDomain(website);
      const info = { ...meta, domain: domain ?? website };

      if (domain) {
        const blocked = findDomainSuppression(tx, domain);
        if (blocked) {
          const existing = tx.select().from(accounts).where(and(eq(accounts.workspaceId, ws()), eq(accounts.domain, domain))).get();
          return finish<Account>(log, "suppressed", null, suppressedReason(blocked), info, existing?.id);
        }
      }

      const parsed = accountInputSchema.safeParse(input);
      if (!parsed.success) {
        return finish<Account>(log, "rejected", null, describeIssues(parsed.error), info);
      }
      const data = parsed.data;

      const existing = tx.select().from(accounts).where(and(eq(accounts.workspaceId, ws()), eq(accounts.domain, data.website))).get();
      if (existing) {
        return finish(log, "duplicate", existing, `account ${existing.domain} already exists`, {
          ...info,
          keptSourceUrl: existing.sourceUrl,
          incomingSourceUrl: data.sourceUrl,
        });
      }

      const now = nowUtc();
      const record = tx
        .insert(accounts)
        .values({
          workspaceId: ws(),
          domain: data.website,
          name: data.name,
          segment: data.segment,
          sourceUrl: data.sourceUrl,
          sourceDate: data.sourceDate,
          icpFitScore: data.icpFitScore ?? null,
          icpFitReasoning: data.icpFitReasoning,
          rawLogId: data.rawLogId ?? null,
          checkedAt: now,
          createdAt: now,
          updatedAt: now,
        })
        .returning()
        .get();
      return finish(log, "created", record, `created ${record.domain}`, {
        ...info,
        sourceUrl: record.sourceUrl,
        sourceDate: record.sourceDate,
      });
    });
  }

  /** Blank values never replace stored values. */
  function updateAccount(input: AccountUpdateInput, ctx: Context): MutationResult<Account> {
    return mutate(ctx, "account", "account.update", (tx, log) => {
      const existing = accountById(tx, idField(input, "id"));
      if (existing) {
        const blocked = findDomainSuppression(tx, existing.domain);
        if (blocked) {
          return finish<Account>(log, "suppressed", null, suppressedReason(blocked), { domain: existing.domain }, existing.id);
        }
      }
      const parsed = accountUpdateSchema.safeParse(input);
      if (!parsed.success) return finish<Account>(log, "rejected", null, describeIssues(parsed.error));
      if (!existing) return finish<Account>(log, "rejected", null, "account not found");

      const next = {
        name: parsed.data.name ?? existing.name,
        segment: parsed.data.segment ?? existing.segment,
        status: parsed.data.status ?? existing.status,
      };
      const changed = (Object.keys(next) as (keyof typeof next)[]).filter((k) => next[k] !== existing[k]);
      if (changed.length === 0) {
        return finish(log, "duplicate", existing, "no changes; existing values kept", { domain: existing.domain });
      }
      const record = tx
        .update(accounts)
        .set({ ...next, updatedAt: nowUtc() })
        .where(eq(accounts.id, existing.id))
        .returning()
        .get();
      return finish(log, "updated", record, `updated ${changed.join(", ")}`, {
        domain: record.domain,
        changed,
      });
    });
  }

  /** Stores the latest qualification decision. Suppression always wins. */
  function recordQualification(input: QualificationInput, ctx: Context): MutationResult<Account> {
    return mutate(ctx, "account", "account.qualify", (tx, log) => {
      const parsed = qualificationInputSchema.safeParse(input);
      if (!parsed.success) return finish<Account>(log, "rejected", null, describeIssues(parsed.error));
      const account = accountById(tx, parsed.data.accountId);
      if (!account) return finish<Account>(log, "rejected", null, "account not found");

      let { status, score, reasons } = parsed.data;
      const blocked = findDomainSuppression(tx, account.domain);
      if (blocked && status !== "suppressed") {
        status = "suppressed";
        score = null;
        reasons = [suppressedReason(blocked)];
      }
      const record = tx
        .update(accounts)
        .set({ qualificationStatus: status, qualificationScore: score, qualificationReasons: reasons, qualifiedAt: nowUtc() })
        .where(eq(accounts.id, account.id))
        .returning()
        .get();
      const outcome = status === "suppressed" ? "suppressed" : status === "shortlisted" ? "updated" : "held";
      log({
        outcome,
        entityId: account.id,
        details: {
          reason: `${status}${score === null ? "" : ` (${score})`}: ${reasons[0]}`,
          domain: account.domain,
          qualificationStatus: status,
          qualificationScore: score,
          reasons,
        },
      });
      return { outcome: status === "shortlisted" ? "updated" : "held", record, reason: reasons[0] };
    });
  }

  function listAccounts(query: { search?: string } = {}): Account[] {
    const { search } = accountQuerySchema.parse(query);
    if (!search) return db.select().from(accounts).where(eq(accounts.workspaceId, ws())).orderBy(desc(accounts.id)).all();
    const pattern = `%${search.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    const match = (col: typeof accounts.domain | typeof accounts.name | typeof accounts.segment) =>
      sql`${col} LIKE ${pattern} ESCAPE '\\'`;
    return db
      .select()
      .from(accounts)
      .where(and(eq(accounts.workspaceId, ws()), or(match(accounts.domain), match(accounts.name), match(accounts.segment))))
      .orderBy(desc(accounts.id))
      .all();
  }

  function getAccountByDomain(domain: string): Account | null {
    const key = normalizeDomain(domain);
    if (!key) return null;
    return db.select().from(accounts).where(and(eq(accounts.workspaceId, ws()), eq(accounts.domain, key))).get() ?? null;
  }

  /** The only entry point later layers should use to pick accounts for processing. */
  function listProcessingQueue(): Account[] {
    return db
      .select()
      .from(accounts)
      .where(and(eq(accounts.workspaceId, ws()), inArray(accounts.status, ["new", "qualified"])))
      .orderBy(accounts.id)
      .all()
      .filter(
        (account) =>
          account.qualificationStatus !== "disqualified" &&
          account.qualificationStatus !== "suppressed" &&
          !findDomainSuppression(db, account.domain),
      );
  }

  // ---------- people ----------

  function createPerson(input: PersonInput, ctx: Context): MutationResult<Person> {
    return mutate(ctx, "person", "person.create", (tx, log) => {
      const account = accountById(tx, idField(input, "accountId"));
      const rawEmail = normalizeEmail(stringField(input, "email"));
      const blocked = account
        ? findPersonSuppression(tx, account, rawEmail)
        : rawEmail
          ? findEmailSuppression(tx, rawEmail)
          : null;
      if (blocked) return finish<Person>(log, "suppressed", null, suppressedReason(blocked));

      const parsed = personInputSchema.safeParse(input);
      if (!parsed.success) return finish<Person>(log, "rejected", null, describeIssues(parsed.error));
      if (!account) return finish<Person>(log, "rejected", null, "account not found");
      const data = parsed.data;

      const nameKey = `${account.domain}:${normalizeNameKey(data.name)}`;
      const personKey = data.profileUrl
        ? `profile:${data.profileUrl}`
        : data.email
          ? `email:${data.email}`
          : `name:${nameKey}`;

      const matches = new Map<number, Person>();
      const collect = (rows: Person[]) => rows.forEach((row) => matches.set(row.id, row));
      collect(tx.select().from(people).where(and(eq(people.workspaceId, ws()), eq(people.personKey, personKey))).all());
      if (data.profileUrl) collect(tx.select().from(people).where(and(eq(people.workspaceId, ws()), eq(people.profileUrl, data.profileUrl))).all());
      if (data.email) collect(tx.select().from(people).where(and(eq(people.workspaceId, ws()), eq(people.email, data.email))).all());
      collect(
        tx
          .select()
          .from(people)
          .where(eq(people.accountId, account.id))
          .all()
          .filter((p) => normalizeNameKey(p.name) === normalizeNameKey(data.name)),
      );

      if (matches.size > 1) {
        return finish<Person>(log, "rejected", null, "matches more than one existing person");
      }
      const [existing] = matches.values();
      if (existing) {
        const conflict =
          existing.accountId !== account.id ||
          (existing.email && data.email && existing.email !== data.email) ||
          (existing.profileUrl && data.profileUrl && existing.profileUrl !== data.profileUrl);
        if (conflict) {
          return finish<Person>(
            log,
            "rejected",
            null,
            "conflicts with an existing person",
            { domain: account.domain },
            existing.id,
          );
        }
        return finish(log, "duplicate", existing, `person ${existing.name} already exists`, {
          domain: account.domain,
        });
      }

      const now = nowUtc();
      const record = tx
        .insert(people)
        .values({
          workspaceId: ws(),
          personKey,
          accountId: account.id,
          name: data.name,
          title: data.title,
          profileUrl: data.profileUrl,
          email: data.email,
          emailVerificationStatus: data.emailVerificationStatus,
          verifiedAt: data.emailVerificationStatus === "unchecked" ? null : (data.verifiedAt ?? now),
          sourceUrl: data.sourceUrl,
          checkedAt: data.checkedAt ?? now,
        })
        .returning()
        .get();
      return finish(log, "created", record, `created person at ${account.domain}`, {
        domain: account.domain,
        emailVerificationStatus: record.emailVerificationStatus,
        hasEmail: record.email !== null,
      });
    });
  }

  function listPeople(accountId?: number): Person[] {
    const query = db.select().from(people);
    return (accountId === undefined ? query.where(eq(people.workspaceId, ws())) : query.where(and(eq(people.workspaceId, ws()), eq(people.accountId, idSchema.parse(accountId)))))
      .orderBy(people.id)
      .all();
  }

  function contactabilityOf(target: Reader, person: Person): ContactDecision {
    const account = accountById(target, person.accountId);
    if (!account) return { decision: "BLOCKED", reason: "account not found" };
    return evaluateContactability(person, findPersonSuppression(target, account, person.email) !== null);
  }

  function checkContactability(personId: number): ContactDecision {
    const person = personById(db, idSchema.parse(personId));
    if (!person) return { decision: "BLOCKED", reason: "person not found" };
    return contactabilityOf(db, person);
  }

  function getPerson(id: number): Person | null {
    return personById(db, idSchema.parse(id));
  }

  function getPersonContactability(personId: number): ContactabilityResult {
    const person = personById(db, idSchema.parse(personId));
    if (!person) return { status: "BLOCKED", reason: "person not found" };
    const account = accountById(db, person.accountId);
    if (!account) return { status: "BLOCKED", reason: "account not found" };
    return getContactability(person, findPersonSuppression(db, account, person.email) !== null);
  }

  /** Records the latest public evidence that a person still holds their role. */
  function refreshPersonSource(input: PersonSourceInput, ctx: Context): MutationResult<Person> {
    return mutate(ctx, "person", "person.source", (tx, log) => {
      const person = personById(tx, idField(input, "personId"));
      const account = person ? accountById(tx, person.accountId) : null;
      const blocked = person && account ? findPersonSuppression(tx, account, person.email) : null;
      if (blocked) return finish<Person>(log, "suppressed", null, suppressedReason(blocked), {}, person?.id);
      const parsed = personSourceSchema.safeParse(input);
      if (!parsed.success) return finish<Person>(log, "rejected", null, describeIssues(parsed.error), {}, person?.id);
      if (!person) return finish<Person>(log, "rejected", null, "person not found");
      const data = parsed.data;
      const profileTaken = data.profileUrl ? tx.select().from(people).where(and(eq(people.workspaceId, ws()), eq(people.profileUrl, data.profileUrl))).get() : null;
      const record = tx
        .update(people)
        .set({
          sourceUrl: data.sourceUrl,
          checkedAt: data.checkedAt,
          title: data.title ?? person.title,
          profileUrl: person.profileUrl ?? (profileTaken ? null : data.profileUrl),
        })
        .where(eq(people.id, person.id))
        .returning()
        .get();
      return finish(log, "updated", record, "refreshed role evidence", { sourceUrl: data.sourceUrl, checkedAt: data.checkedAt });
    });
  }

  /** Stores a verified email. Invalid emails are moved to dropped_email. */
  function setPersonEmail(input: PersonEmailInput, ctx: Context): MutationResult<Person> {
    return mutate(ctx, "person", "person.email", (tx, log) => {
      const person = personById(tx, idField(input, "personId"));
      const account = person ? accountById(tx, person.accountId) : null;
      const rawEmail = normalizeEmail(stringField(input, "email"));
      const blocked = account ? findPersonSuppression(tx, account, rawEmail) : null;
      if (blocked) return finish<Person>(log, "suppressed", null, suppressedReason(blocked), {}, person?.id);

      const parsed = personEmailSchema.safeParse(input);
      if (!parsed.success) return finish<Person>(log, "rejected", null, describeIssues(parsed.error), {}, person?.id);
      if (!person) return finish<Person>(log, "rejected", null, "person not found");
      const data = parsed.data;

      if (person.emailVerificationStatus === "valid") {
        return finish(log, "duplicate", person, "existing valid email kept");
      }
      const owner = tx.select().from(people).where(and(eq(people.workspaceId, ws()), eq(people.email, data.email))).get();
      if (owner && owner.id !== person.id) {
        return finish<Person>(log, "rejected", null, "email already belongs to another person", {}, person.id);
      }

      const now = nowUtc();
      if (data.status === "invalid") {
        const keepExisting = person.email !== null && person.email !== data.email;
        const record = tx
          .update(people)
          .set({
            ...(keepExisting
              ? {}
              : { email: null, emailVerificationStatus: "unchecked" as const, verifiedAt: null, emailSource: null, emailFoundAt: null }),
            droppedEmail: data.email,
            droppedAt: now,
          })
          .where(eq(people.id, person.id))
          .returning()
          .get();
        return finish(log, "updated", record, "DROP_EMAIL: invalid email dropped", {
          droppedEmail: data.email,
          emailSource: data.emailSource,
        });
      }

      const record = tx
        .update(people)
        .set({
          email: data.email,
          emailSource: data.emailSource,
          emailFoundAt: data.emailFoundAt,
          emailVerificationStatus: data.status,
          verifiedAt: now,
          droppedEmail: null,
          droppedAt: null,
        })
        .where(eq(people.id, person.id))
        .returning()
        .get();
      const contact = getContactability(record);
      return finish(log, contact.status === "ELIGIBLE" ? "updated" : "held", record, `${contact.status}: ${contact.reason}`, {
        emailSource: data.emailSource,
        emailVerificationStatus: data.status,
      });
    });
  }

  function recordAttempt(input: AttemptInput, ctx: Context & { runId: number }): EnrichmentAttempt {
    return mutate(ctx, input.personId ? "person" : "account", `enrichment.${input.stage}`, (tx, log) => {
      const data = attemptInputSchema.parse(input);
      const record = tx
        .insert(enrichmentAttempts)
        .values({
          ...data,
          workspaceId: ws(),
          runId: ctx.runId,
          verdict: data.verdict ?? null,
          rawResponse: data.rawResponse ?? null,
          createdAt: nowUtc(),
        })
        .returning()
        .get();
      const outcome: Outcome =
        data.status === "error" ? "failed" : data.status === "hit" ? "completed" : data.status === "miss" ? "completed" : "held";
      log({
        outcome,
        entityId: data.personId ?? data.accountId,
        details: {
          reason: `${data.providerName} ${data.status}: ${data.resultSummary}`,
          attemptId: record.id,
          status: data.status,
          ...(data.verdict ? { verdict: data.verdict } : {}),
        },
      });
      return record;
    });
  }

  function listAttempts(filter: { personId?: number; accountId?: number; runId?: number } = {}): EnrichmentAttempt[] {
    const filters = [
      eq(enrichmentAttempts.workspaceId, ws()),
      filter.personId ? eq(enrichmentAttempts.personId, idSchema.parse(filter.personId)) : undefined,
      filter.accountId ? eq(enrichmentAttempts.accountId, idSchema.parse(filter.accountId)) : undefined,
      filter.runId ? eq(enrichmentAttempts.runId, idSchema.parse(filter.runId)) : undefined,
    ].filter((f) => f !== undefined);
    return db
      .select()
      .from(enrichmentAttempts)
      .where(filters.length ? and(...filters) : undefined)
      .orderBy(enrichmentAttempts.id)
      .all();
  }

  function countVerdicts(): Partial<Record<string, number>> {
    const rows = db
      .select({ verdict: enrichmentAttempts.verdict, n: count() })
      .from(enrichmentAttempts)
      .where(and(eq(enrichmentAttempts.workspaceId, ws()), eq(enrichmentAttempts.stage, "email_verifier")))
      .groupBy(enrichmentAttempts.verdict)
      .all();
    return Object.fromEntries(rows.filter((r) => r.verdict).map((r) => [r.verdict!, r.n]));
  }

  // ---------- signals ----------

  function createSignal(input: SignalInput, ctx: Context): MutationResult<Signal> {
    return mutate(ctx, "signal", "signal.create", (tx, log) => {
      const account = accountById(tx, idField(input, "accountId"));
      if (account) {
        const blocked = findDomainSuppression(tx, account.domain);
        if (blocked) {
          return finish<Signal>(log, "suppressed", null, suppressedReason(blocked), { domain: account.domain });
        }
      }
      const evidence = signalEvidenceSchema.safeParse(asRecord(input));
      if (!evidence.success) {
        return finish<Signal>(log, "rejected", null, NO_LINK_NO_SIGNAL, {
          domain: account?.domain,
          missingOrInvalid: evidence.error.issues.map((i) => String(i.path[0])),
        });
      }
      const parsed = signalInputSchema.safeParse(input);
      if (!parsed.success) return finish<Signal>(log, "rejected", null, describeIssues(parsed.error));
      if (!account) return finish<Signal>(log, "rejected", null, "account not found");

      const { sourceUrl, signalDate } = evidence.data;
      const { signalType, description, evidenceKind, rawLogId, score } = parsed.data;
      const signalKey = [account.domain, signalType, sourceUrl].join("|");

      const existing = tx
        .select()
        .from(signals)
        .where(
          and(
            eq(signals.accountId, account.id),
            eq(signals.sourceUrl, sourceUrl),
            eq(signals.signalType, signalType),
          ),
        )
        .get();
      if (existing) {
        return finish(log, "duplicate", existing, "signal already recorded", { domain: account.domain });
      }
      const record = tx
        .insert(signals)
        .values({
          workspaceId: ws(),
          signalKey,
          accountId: account.id,
          signalType,
          description,
          sourceUrl,
          signalDate,
          checkedAt: nowUtc(),
          evidenceKind: evidenceKind ?? null,
          rawLogId: rawLogId ?? null,
          fitScore: score?.fit ?? null,
          timingScore: score?.timing ?? null,
          strengthScore: score?.strength ?? null,
          sourceScore: score?.source ?? null,
          totalScore: score?.total ?? null,
          whyNow: score?.whyNow ?? null,
        })
        .returning()
        .get();
      return finish(log, "created", record, `recorded ${signalType} signal`, {
        domain: account.domain,
        sourceUrl,
        signalDate,
        ...(score ? { totalScore: score.total } : {}),
      });
    });
  }

  function listSignals(accountId?: number): Signal[] {
    const query = db.select().from(signals);
    return (accountId === undefined ? query.where(eq(signals.workspaceId, ws())) : query.where(and(eq(signals.workspaceId, ws()), eq(signals.accountId, idSchema.parse(accountId)))))
      .orderBy(desc(signals.signalDate), desc(signals.id))
      .all();
  }

  // ---------- opportunities ----------

  function createOpportunity(input: OpportunityInput, ctx: Context): MutationResult<OutreachOpportunity> {
    return mutate(ctx, "opportunity", "opportunity.create", (tx, log) => {
      const person = personById(tx, idField(input, "personId"));
      const signal = signalById(tx, idField(input, "signalId"));
      const personAccount = person ? accountById(tx, person.accountId) : null;
      const signalAccount = signal ? accountById(tx, signal.accountId) : null;
      const blocked =
        (person && personAccount ? findPersonSuppression(tx, personAccount, person.email) : null) ??
        (signalAccount ? findDomainSuppression(tx, signalAccount.domain) : null);
      if (blocked) return finish<OutreachOpportunity>(log, "suppressed", null, suppressedReason(blocked));

      const parsed = opportunityInputSchema.safeParse(input);
      if (!parsed.success) {
        return finish<OutreachOpportunity>(log, "rejected", null, describeIssues(parsed.error));
      }
      if (!person || !personAccount) return finish<OutreachOpportunity>(log, "rejected", null, "person not found");
      if (!signal) return finish<OutreachOpportunity>(log, "rejected", null, "signal not found");
      if (person.accountId !== signal.accountId) {
        return finish<OutreachOpportunity>(log, "rejected", null, "person and signal belong to different accounts");
      }

      const existing = tx
        .select()
        .from(outreachOpportunities)
        .where(
          and(
            eq(outreachOpportunities.workspaceId, ws()),
            eq(outreachOpportunities.personId, person.id),
            eq(outreachOpportunities.signalId, signal.id),
            eq(outreachOpportunities.sourceUrl, parsed.data.sourceUrl),
          ),
        )
        .get();
      if (existing) return finish(log, "duplicate", existing, "opportunity already exists");

      const contact = contactabilityOf(tx, person);
      if (contact.decision === "BLOCKED") {
        return finish<OutreachOpportunity>(log, "rejected", null, contact.reason);
      }
      const accountHeld = personAccount.status === "held" || personAccount.status === "disqualified";
      if (personAccount.status === "disqualified" || personAccount.qualificationStatus === "disqualified") {
        return finish<OutreachOpportunity>(log, "rejected", null, "account is disqualified");
      }
      const queued = contact.decision === "ELIGIBLE" && !accountHeld;
      const record = tx
        .insert(outreachOpportunities)
        .values({ ...parsed.data, workspaceId: ws(), status: queued ? "queued" : "held", createdAt: nowUtc() })
        .returning()
        .get();
      return queued
        ? finish(log, "created", record, "opportunity queued")
        : finish(log, "held", record, `opportunity held: ${accountHeld ? "account held" : contact.reason}`);
    });
  }

  function listOpportunities(): OutreachOpportunity[] {
    return db.select().from(outreachOpportunities).where(eq(outreachOpportunities.workspaceId, ws())).orderBy(outreachOpportunities.id).all();
  }

  /** Re-checks suppression and contactability at read time. */
  function listQueuedOpportunities(): OutreachOpportunity[] {
    return db
      .select()
      .from(outreachOpportunities)
      .where(and(eq(outreachOpportunities.workspaceId, ws()), eq(outreachOpportunities.status, "queued")))
      .orderBy(outreachOpportunities.id)
      .all()
      .filter((opportunity) => {
        const person = personById(db, opportunity.personId);
        const account = person ? accountById(db, person.accountId) : null;
        return (
          !!person &&
          !!account &&
          (account.status === "new" || account.status === "qualified") &&
          account.qualificationStatus !== "disqualified" &&
          account.qualificationStatus !== "suppressed" &&
          contactabilityOf(db, person).decision === "ELIGIBLE"
        );
      });
  }

  // ---------- drafts ----------

  function opportunityFor(target: Reader, personId: number, signalId: number, sourceUrl: string): OutreachOpportunity | null {
    return (
      target
        .select()
        .from(outreachOpportunities)
        .where(
          and(
            eq(outreachOpportunities.workspaceId, ws()),
            eq(outreachOpportunities.personId, personId),
            eq(outreachOpportunities.signalId, signalId),
            eq(outreachOpportunities.sourceUrl, sourceUrl),
          ),
        )
        .get() ?? null
    );
  }

  function activeDraftFor(target: Reader, personId: number, signalId: number, sourceUrl: string): Draft | null {
    const opportunity = opportunityFor(target, personId, signalId, sourceUrl);
    if (!opportunity) return null;
    return target.select().from(drafts).where(and(eq(drafts.opportunityId, opportunity.id), ne(drafts.status, "dropped"))).get() ?? null;
  }

  function findActiveDraft(personId: number, signalId: number, sourceUrl: string): Draft | null {
    return activeDraftFor(db, idSchema.parse(personId), idSchema.parse(signalId), sourceUrl);
  }

  /**
   * Saves a draft and its event in one transaction. Drafts that reached generation
   * also get their outreach opportunity in that same transaction.
   */
  function saveDraft(input: DraftInput, ctx: Context & { runId: number }): { draft: Draft; outcome: "saved" | "duplicate" } {
    const action = input.status === "pending_review" ? "draft.create" : "draft.drop";
    return mutate(ctx, "draft", action, (tx, log) => {
      const account = accountById(tx, idSchema.parse(input.accountId));
      if (!account) throw new Error("account not found");
      const person = personById(tx, input.personId);
      const signal = signalById(tx, input.signalId);
      const info = { domain: account.domain, personId: input.personId, signalId: input.signalId, provider: input.providerName, ...input.details };

      let status = input.status;
      let dropReason = input.dropReason ?? null;
      let outcome = input.outcome;
      let opportunity: OutreachOpportunity | null = null;

      if (input.researchBrief && person && signal) {
        const active = activeDraftFor(tx, person.id, signal.id, signal.sourceUrl);
        if (active) {
          log({ outcome: "duplicate", entityId: active.id, details: { ...info, reason: "duplicate_opportunity", dropReason: "duplicate_opportunity" } });
          return { draft: active, outcome: "duplicate" as const };
        }
        const blocked = findPersonSuppression(tx, account, person.email);
        if (status === "pending_review") {
          const recheck = blocked
            ? `suppressed: ${suppressedReason(blocked)}`
            : account.qualificationStatus !== "shortlisted" || (account.status !== "new" && account.status !== "qualified")
              ? `not_shortlisted: account is ${account.qualificationStatus ?? "not qualified"}`
              : getContactability(person).status !== "ELIGIBLE"
                ? `contact_not_eligible: ${getContactability(person).reason}`
                : null;
          if (recheck) {
            status = "dropped";
            dropReason = recheck;
            outcome = blocked ? "suppressed" : "held";
          }
        }
        opportunity = opportunityFor(tx, person.id, signal.id, signal.sourceUrl);
        if (!opportunity && !blocked) {
          const eligible = status === "pending_review";
          opportunity = tx
            .insert(outreachOpportunities)
            .values({ workspaceId: ws(), personId: person.id, signalId: signal.id, sourceUrl: signal.sourceUrl, status: eligible ? "queued" : "held", createdAt: nowUtc() })
            .returning()
            .get();
          writeEvent(tx, ctx, {
            entityType: "opportunity",
            entityId: opportunity.id,
            action: "opportunity.create",
            outcome: eligible ? "created" : "held",
            details: { reason: eligible ? "opportunity queued for drafting" : "opportunity held after a dropped draft", domain: account.domain },
          });
        } else if (opportunity && status === "pending_review" && opportunity.status === "held") {
          opportunity = tx.update(outreachOpportunities).set({ status: "queued" }).where(eq(outreachOpportunities.id, opportunity.id)).returning().get();
          writeEvent(tx, ctx, {
            entityType: "opportunity",
            entityId: opportunity.id,
            action: "opportunity.queue",
            outcome: "updated",
            details: { reason: "opportunity queued for a pending draft", domain: account.domain },
          });
        }
      } else if (status === "dropped") {
        const previous = tx
          .select()
          .from(drafts)
          .where(and(eq(drafts.accountId, account.id), eq(drafts.status, "dropped"), sql`${drafts.researchBrief} IS NULL`))
          .all()
          .find((d) => d.personId === input.personId && d.signalId === input.signalId && d.dropReason === dropReason);
        if (previous) {
          log({ outcome, entityId: previous.id, details: { ...info, reason: dropReason, dropReason, repeated: true } });
          return { draft: previous, outcome: "saved" as const };
        }
      }

      const draft = tx
        .insert(drafts)
        .values({
          workspaceId: ws(),
          runId: ctx.runId,
          opportunityId: opportunity?.id ?? null,
          accountId: account.id,
          personId: input.personId,
          signalId: input.signalId,
          status,
          subject: input.subject ?? null,
          body: input.body ?? null,
          wordCount: input.wordCount ?? null,
          sentenceCount: input.sentenceCount ?? null,
          citedSignalUrl: input.citedSignalUrl ?? null,
          citedProofUrl: input.citedProofUrl ?? null,
          researchBrief: input.researchBrief ?? null,
          validatorChecks: input.validatorChecks ?? null,
          dropReason,
          providerName: input.providerName,
          modelName: input.modelName,
          stylePreset: input.stylePreset ?? "direct_founder",
          createdAt: nowUtc(),
        })
        .returning()
        .get();
      log({
        outcome,
        entityId: draft.id,
        details: {
          ...info,
          reason: dropReason ?? `draft pending review (${draft.wordCount} words, ${draft.sentenceCount} sentences)`,
          status,
          ...(dropReason ? { dropReason } : {}),
          opportunityId: draft.opportunityId,
        },
      });
      return { draft, outcome: "saved" as const };
    });
  }

  function listDrafts(filter: { status?: Draft["status"]; runId?: number } = {}): Draft[] {
    const filters = [
      eq(drafts.workspaceId, ws()),
      filter.status ? eq(drafts.status, filter.status) : undefined,
      filter.runId ? eq(drafts.runId, idSchema.parse(filter.runId)) : undefined,
    ].filter((f) => f !== undefined);
    return db
      .select()
      .from(drafts)
      .where(filters.length ? and(...filters) : undefined)
      .orderBy(desc(drafts.id))
      .all();
  }

  function latestRun(kind: RunKind): Run | null {
    return db.select().from(runs).where(and(eq(runs.workspaceId, ws()), eq(runs.kind, runKindSchema.parse(kind)))).orderBy(desc(runs.id)).limit(1).get() ?? null;
  }

  // ---------- suppression ----------

  function addSuppression(input: SuppressionInput, ctx: Context): MutationResult<Suppression> {
    return mutate(ctx, "suppression", "suppression.add", (tx, log) => {
      const parsed = suppressionInputSchema.safeParse(input);
      if (!parsed.success) {
        return finish<Suppression>(log, "rejected", null, describeIssues(parsed.error));
      }
      const data = parsed.data;
      const existing = tx
        .select()
        .from(suppression)
        .where(and(eq(suppression.workspaceId, ws()), eq(suppression.type, data.type), eq(suppression.value, data.value)))
        .get();
      if (existing) {
        return finish(log, "duplicate", existing, `${existing.value} is already suppressed`, {
          type: existing.type,
          value: existing.value,
        });
      }
      const record = tx
        .insert(suppression)
        .values({ ...data, workspaceId: ws(), createdAt: nowUtc() })
        .returning()
        .get();
      cancelActiveSequences(tx, ctx, writeEvent, record.type === "email" ? { email: record.value, reason: "suppression" } : { domain: record.value, reason: "suppression" });
      return finish(log, "created", record, `suppressed ${record.type} ${record.value}`, {
        type: record.type,
        value: record.value,
        suppressionReason: record.reason,
        addedBy: record.addedBy,
      });
    });
  }

  /** Adds missing entries in one transaction. Existing entries are never changed or removed. */
  function syncSuppression(entries: SuppressionInput[], ctx: Context): { added: string[]; existing: number } {
    return mutate(ctx, "suppression", "suppression.sync", (tx, log) => {
      const added: string[] = [];
      let existing = 0;
      for (const entry of entries) {
        const data = suppressionInputSchema.parse(entry);
        const found = tx
          .select({ id: suppression.id })
          .from(suppression)
          .where(and(eq(suppression.workspaceId, ws()), eq(suppression.type, data.type), eq(suppression.value, data.value)))
          .get();
        if (found) {
          existing++;
          continue;
        }
        tx.insert(suppression).values({ ...data, workspaceId: ws(), createdAt: nowUtc() }).run();
        cancelActiveSequences(tx, ctx, writeEvent, data.type === "email" ? { email: data.value, reason: "suppression" } : { domain: data.value, reason: "suppression" });
        added.push(data.value);
      }
      log({
        outcome: added.length ? "created" : "completed",
        details: { reason: `synced ${added.length} new, ${existing} already present`, added, existing },
      });
      return { added, existing };
    });
  }

  function findSuppressionForDomain(domain: string): Suppression | null {
    const key = normalizeDomain(domain);
    return key ? findDomainSuppression(db, key) : null;
  }

  function listSuppression(): Suppression[] {
    return db.select().from(suppression).where(eq(suppression.workspaceId, ws())).orderBy(desc(suppression.id)).all();
  }

  function isDomainSuppressed(domain: string): boolean {
    const key = normalizeDomain(domain);
    return key !== null && findDomainSuppression(db, key) !== null;
  }

  function isEmailSuppressed(email: string): boolean {
    const key = normalizeEmail(email);
    return key !== null && findEmailSuppression(db, key) !== null;
  }

  // ---------- runs ----------

  function startRun(kind: RunKind, ctx: Context, details: Record<string, unknown> = {}): Run {
    const runCtx: Context = { actor: ctx.actor };
    return mutate(runCtx, "run", "run.start", (tx, log) => {
      const run = tx
        .insert(runs)
        .values({ workspaceId: ws(), kind: runKindSchema.parse(kind), startedAt: nowUtc() })
        .returning()
        .get();
      log({ outcome: "started", entityId: run.id, runId: run.id, details: { kind: run.kind, ...details } });
      return run;
    });
  }

  function finishRun(input: RunFinishInput, ctx: Context): Run {
    return mutate({ actor: ctx.actor, runId: input.id }, "run", "run.finish", (tx, log) => {
      const { id, error, ...values } = runFinishSchema.parse(input);
      const run = tx
        .update(runs)
        .set({ ...values, endedAt: nowUtc() })
        .where(and(eq(runs.id, id), eq(runs.workspaceId, ws()), eq(runs.status, "running")))
        .returning()
        .get();
      if (!run) throw new Error(`run ${id} is not running`);
      log({ outcome: values.status, entityId: id, runId: id, details: { ...values, ...(error ? { reason: error } : {}) } });
      return run;
    });
  }

  function listRuns(limit = 20): Run[] {
    return db.select().from(runs).where(eq(runs.workspaceId, ws())).orderBy(desc(runs.id)).limit(idSchema.parse(limit)).all();
  }

  // ---------- provider raw logs ----------

  function recordRawLog(input: RawLogInput, ctx: Context & { runId: number }): ProviderRawLog {
    return mutate(ctx, "run", "provider.raw_log", (tx, log) => {
      const data = rawLogInputSchema.parse(input);
      const record = tx
        .insert(providerRawLogs)
        .values({
          ...data,
          workspaceId: ws(),
          runId: ctx.runId,
          requestSummary: redact(data.requestSummary) as Record<string, unknown>,
          response: data.response ?? {},
          createdAt: nowUtc(),
        })
        .returning()
        .get();
      log({
        outcome: "completed",
        entityId: ctx.runId,
        details: {
          reason: `stored ${record.provider} ${record.operation} response for ${record.queryOrDomain} (HTTP ${record.httpStatus ?? "none"})`,
          rawLogId: record.id,
        },
      });
      return record;
    });
  }

  function getRawLog(id: number): ProviderRawLog | null {
    return db.select().from(providerRawLogs).where(and(eq(providerRawLogs.id, idSchema.parse(id)), eq(providerRawLogs.workspaceId, ws()))).get() ?? null;
  }

  function listRawLogs(filter: { runId?: number; queryOrDomain?: string; limit?: number } = {}): ProviderRawLog[] {
    const filters = [
      eq(providerRawLogs.workspaceId, ws()),
      filter.runId ? eq(providerRawLogs.runId, idSchema.parse(filter.runId)) : undefined,
      filter.queryOrDomain ? eq(providerRawLogs.queryOrDomain, filter.queryOrDomain) : undefined,
    ].filter((f) => f !== undefined);
    return db
      .select()
      .from(providerRawLogs)
      .where(filters.length ? and(...filters) : undefined)
      .orderBy(desc(providerRawLogs.id))
      .limit(Math.min(filter.limit ?? 50, 200))
      .all();
  }

  function getAccount(id: number): Account | null {
    return accountById(db, idSchema.parse(id));
  }

  /** Records a pipeline decision that changes no record, such as a cap being reached. */
  function recordDecision(
    event: { entityType: EntityType; entityId?: number | null; action: string; outcome: Outcome; reason: string; details?: Record<string, unknown> },
    ctx: Context,
  ): void {
    mutate(ctx, event.entityType, event.action, (_tx, log) => {
      log({
        outcome: event.outcome,
        entityId: event.entityId ?? null,
        details: { ...event.details, reason: event.reason },
      });
    });
  }

  // ---------- events ----------

  /** Records a rejection that happened before a repository call, such as a malformed CSV row. */
  function recordRejection(
    entityType: EntityType,
    action: string,
    reason: string,
    ctx: Context,
    details: Record<string, unknown> = {},
  ): void {
    mutate(ctx, entityType, action, (_tx, log) => {
      log({ outcome: "rejected", details: { ...details, reason } });
    });
  }

  function recordExport(details: Record<string, unknown>, ctx: Context): void {
    mutate(ctx, "export", "export.csv", (_tx, log) => {
      log({ outcome: "completed", details });
    });
  }

  function listEvents(query: EventQuery = {}): EventLogEntry[] {
    const { outcome, runId, limit } = eventQuerySchema.parse(query);
    const filters = [
      eq(events.workspaceId, ws()),
      outcome ? eq(events.outcome, outcome) : undefined,
      runId ? eq(events.runId, runId) : undefined,
    ].filter((f) => f !== undefined);
    return db
      .select()
      .from(events)
      .where(filters.length ? and(...filters) : undefined)
      .orderBy(desc(events.id))
      .limit(limit)
      .all();
  }

  function countEvents(action: string): number {
    return db.select({ n: count() }).from(events).where(and(eq(events.workspaceId, ws()), eq(events.action, action))).get()?.n ?? 0;
  }

  function listAllEvents(): EventLogEntry[] {
    return db.select().from(events).where(eq(events.workspaceId, ws())).orderBy(events.id).all();
  }

  function getStats() {
    const total = (table: typeof accounts | typeof suppression) =>
      db.select({ n: count() }).from(table).where(eq(table.workspaceId, ws())).get()?.n ?? 0;
    const byOutcome = new Map(
      db
        .select({ outcome: events.outcome, n: count() })
        .from(events)
        .where(eq(events.workspaceId, ws()))
        .groupBy(events.outcome)
        .all()
        .map((row) => [row.outcome, row.n]),
    );
    const duplicatesPrevented =
      db
        .select({ n: count() })
        .from(events)
        .where(and(eq(events.workspaceId, ws()), eq(events.outcome, "duplicate"), sql`${events.action} <> 'account.update'`))
        .get()?.n ?? 0;
    return {
      accounts: total(accounts),
      suppressed: total(suppression),
      duplicatesPrevented,
      errors: (byOutcome.get("rejected") ?? 0) + (byOutcome.get("failed") ?? 0),
      eventsByOutcome: Object.fromEntries(byOutcome) as Partial<Record<Outcome, number>>,
    };
  }

  function listWorkspaces(): Workspace[] {
    return db.select().from(workspaces).orderBy(workspaces.name).all();
  }

  function getWorkspace(id: string): Workspace | null {
    return db.select().from(workspaces).where(eq(workspaces.id, id)).get() ?? null;
  }

  function readPersistedWorkspaceId(): string | null {
    return db.select({ id: workspaceState.workspaceId }).from(workspaceState).where(eq(workspaceState.id, "active")).get()?.id ?? null;
  }

  function writePersistedWorkspaceId(id: string): void {
    db.update(workspaceState).set({ workspaceId: id }).where(eq(workspaceState.id, "active")).run();
  }

  function createWorkspace(row: Workspace, ctx: Context): Workspace {
    return runWithWorkspace(row.id, () =>
      mutate(ctx, "brain", "workspace_created", (tx, log) => {
        const created = tx.insert(workspaces).values(row).returning().get();
        log({
          outcome: "created",
          details: { reason: `created workspace ${created.slug}`, slug: created.slug, productName: created.productName },
        });
        return created;
      }),
    );
  }

  function updateWorkspace(
    id: string,
    patch: Partial<Pick<Workspace, "name" | "productName" | "productUrl" | "tagline" | "doNotPitch" | "defaultOwner" | "onboardingCompleted">>,
    ctx: Context,
  ): Workspace {
    return runWithWorkspace(id, () =>
      mutate(ctx, "brain", "workspace_updated", (tx, log) => {
        const updated = tx
          .update(workspaces)
          .set({ ...patch, updatedAt: nowUtc() })
          .where(eq(workspaces.id, id))
          .returning()
          .get();
        if (!updated) throw new Error(`workspace ${id} was not found`);
        log({
          outcome: "updated",
          details: { reason: `updated workspace ${updated.slug}`, slug: updated.slug, onboardingCompleted: updated.onboardingCompleted },
        });
        return updated;
      }),
    );
  }

  function deleteWorkspace(id: string): void {
    if (id === "default") throw new Error("cannot delete the default workspace");
    db.delete(workspaces).where(eq(workspaces.id, id)).run();
  }

  return {
    ...createOutboundRepository({ db, mutate, writeEvent, findPersonSuppression }),
    ...createSequencesRepository({ db, mutate, writeEvent, findPersonSuppression }),
    ...createDeliverabilityRepository({ db, mutate, writeEvent }),
    ...createCrmRepository({ db, mutate }),
    ...createAuthRepository({ db, mutate }),
    ...createBrainRepository({ db, mutate }),
    ...createInboundRepository({ db, mutate, writeEvent }),
    ...createProductionRepository({ db, mutate }),
    ...createCostsRepository({ db, mutate }),
    ...createVoiceRepository({ db, mutate }),
    createAccount,
    updateAccount,
    recordQualification,
    syncSuppression,
    findSuppressionForDomain,
    listAccounts,
    getAccountByDomain,
    getAccount,
    recordRawLog,
    getRawLog,
    listRawLogs,
    recordDecision,
    listProcessingQueue,
    createPerson,
    listPeople,
    checkContactability,
    getPerson,
    getPersonContactability,
    refreshPersonSource,
    setPersonEmail,
    recordAttempt,
    listAttempts,
    countVerdicts,
    createSignal,
    listSignals,
    createOpportunity,
    listOpportunities,
    listQueuedOpportunities,
    findActiveDraft,
    saveDraft,
    listDrafts,
    latestRun,
    addSuppression,
    listSuppression,
    isDomainSuppressed,
    isEmailSuppressed,
    startRun,
    finishRun,
    listRuns,
    recordRejection,
    recordExport,
    logFailure,
    listEvents,
    listAllEvents,
    countEvents,
    getStats,
    listWorkspaces,
    getWorkspace,
    readPersistedWorkspaceId,
    writePersistedWorkspaceId,
    createWorkspace,
    updateWorkspace,
    deleteWorkspace,
  };
}

export type Repository = ReturnType<typeof createRepository>;
