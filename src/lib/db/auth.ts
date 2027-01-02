import { and, count, eq, gte } from "drizzle-orm";
import type { PlanStatus, PlanTier, WorkspaceRole } from "../domain/constants";
import { nowUtc } from "../domain/normalize";
import type { Db, Tx } from "./client";
import type { Context } from "./repository";
import type { EntityType, Outcome } from "../domain/constants";
import {
  drafts,
  enrichmentAttempts,
  sends,
  sessions,
  users,
  workspaceMembers,
  workspacePlans,
  type Session,
  type User,
  type WorkspaceMember,
  type WorkspacePlan,
} from "./schema";

type Log = (event: { outcome: Outcome; entityId?: number | null; details?: Record<string, unknown> }) => void;

export type AuthRepoDeps = {
  db: Db;
  mutate: <T>(ctx: Context, entityType: EntityType, action: string, body: (tx: Tx, log: Log) => T) => T;
};

export type PlanMetric = "enrichment" | "draft" | "send";

export function createAuthRepository({ db, mutate }: AuthRepoDeps) {
  function countUsers(): number {
    return db.select({ n: count() }).from(users).get()?.n ?? 0;
  }

  function getUserById(id: number): User | null {
    return db.select().from(users).where(eq(users.id, id)).get() ?? null;
  }

  function getUserByEmail(email: string): User | null {
    return db.select().from(users).where(eq(users.email, email)).get() ?? null;
  }

  function insertUser(input: { email: string; name: string; passwordHash: string }, ctx: Context): User {
    return mutate(ctx, "run", "auth.signup", (tx, log) => {
      const created = tx
        .insert(users)
        .values({ email: input.email, name: input.name, passwordHash: input.passwordHash, createdAt: nowUtc() })
        .returning()
        .get();
      log({ outcome: "created", entityId: created.id, details: { reason: "user signed up", email: created.email } });
      return created;
    });
  }

  function insertSession(input: { userId: number; tokenHash: string; activeWorkspaceId: string | null; expiresAt: string }, ctx: Context): Session {
    return mutate(ctx, "run", "auth.session", (tx, log) => {
      const created = tx
        .insert(sessions)
        .values({
          userId: input.userId,
          tokenHash: input.tokenHash,
          activeWorkspaceId: input.activeWorkspaceId,
          expiresAt: input.expiresAt,
          createdAt: nowUtc(),
        })
        .returning()
        .get();
      log({ outcome: "created", entityId: created.id, details: { reason: "session created", userId: created.userId } });
      return created;
    });
  }

  function getSessionByTokenHash(tokenHash: string): Session | null {
    return db.select().from(sessions).where(eq(sessions.tokenHash, tokenHash)).get() ?? null;
  }

  function listSessions(): Session[] {
    return db.select().from(sessions).all();
  }

  function deleteSessionByTokenHash(tokenHash: string, ctx: Context): void {
    mutate(ctx, "run", "auth.logout", (tx, log) => {
      tx.delete(sessions).where(eq(sessions.tokenHash, tokenHash)).run();
      log({ outcome: "completed", details: { reason: "session revoked" } });
    });
  }

  function updateSessionWorkspace(sessionId: number, workspaceId: string, ctx: Context): void {
    mutate(ctx, "run", "auth.workspace", (tx, log) => {
      tx.update(sessions).set({ activeWorkspaceId: workspaceId }).where(eq(sessions.id, sessionId)).run();
      log({ outcome: "updated", entityId: sessionId, details: { reason: "session workspace updated", workspaceId } });
    });
  }

  function insertWorkspaceMember(input: { workspaceId: string; userId: number; role: WorkspaceRole }, ctx: Context): WorkspaceMember {
    return mutate(ctx, "brain", "workspace.member", (tx, log) => {
      const created = tx
        .insert(workspaceMembers)
        .values({ workspaceId: input.workspaceId, userId: input.userId, role: input.role, createdAt: nowUtc() })
        .returning()
        .get();
      log({
        outcome: "created",
        entityId: created.id,
        details: { reason: "workspace membership granted", workspaceId: created.workspaceId, userId: created.userId, role: created.role },
      });
      return created;
    });
  }

  function getWorkspaceMember(workspaceId: string, userId: number): WorkspaceMember | null {
    return (
      db
        .select()
        .from(workspaceMembers)
        .where(and(eq(workspaceMembers.workspaceId, workspaceId), eq(workspaceMembers.userId, userId)))
        .get() ?? null
    );
  }

  function listWorkspaceMembersForUser(userId: number): WorkspaceMember[] {
    return db.select().from(workspaceMembers).where(eq(workspaceMembers.userId, userId)).all();
  }

  function getWorkspacePlan(workspaceId: string): WorkspacePlan | null {
    return db.select().from(workspacePlans).where(eq(workspacePlans.workspaceId, workspaceId)).get() ?? null;
  }

  function upsertWorkspacePlan(
    input: {
      workspaceId: string;
      planTier: PlanTier;
      status: PlanStatus;
      stripeCustomerId?: string | null;
      stripeSubscriptionId?: string | null;
      monthlyEnrichmentLimit: number;
      monthlyDraftLimit: number;
      monthlySendLimit: number;
      allowLiveSend: boolean;
    },
    ctx: Context,
  ): WorkspacePlan {
    return mutate(ctx, "run", "plan.update", (tx, log) => {
      const existing = tx.select().from(workspacePlans).where(eq(workspacePlans.workspaceId, input.workspaceId)).get();
      const row = {
        planTier: input.planTier,
        status: input.status,
        stripeCustomerId: input.stripeCustomerId ?? existing?.stripeCustomerId ?? null,
        stripeSubscriptionId: input.stripeSubscriptionId ?? existing?.stripeSubscriptionId ?? null,
        monthlyEnrichmentLimit: input.monthlyEnrichmentLimit,
        monthlyDraftLimit: input.monthlyDraftLimit,
        monthlySendLimit: input.monthlySendLimit,
        allowLiveSend: input.allowLiveSend,
        updatedAt: nowUtc(),
      };
      const saved = existing
        ? tx.update(workspacePlans).set(row).where(eq(workspacePlans.workspaceId, input.workspaceId)).returning().get()
        : tx.insert(workspacePlans).values({ workspaceId: input.workspaceId, ...row }).returning().get();
      log({
        outcome: existing ? "updated" : "created",
        details: { reason: `workspace plan ${saved.planTier}`, workspaceId: saved.workspaceId, planTier: saved.planTier },
      });
      return saved;
    });
  }

  function countMonthlyPlanUsage(workspaceId: string, metric: PlanMetric, monthStart: string): number {
    if (metric === "enrichment") {
      return (
        db
          .select({ n: count() })
          .from(enrichmentAttempts)
          .where(and(eq(enrichmentAttempts.workspaceId, workspaceId), gte(enrichmentAttempts.createdAt, monthStart)))
          .get()?.n ?? 0
      );
    }
    if (metric === "draft") {
      return (
        db
          .select({ n: count() })
          .from(drafts)
          .where(and(eq(drafts.workspaceId, workspaceId), gte(drafts.createdAt, monthStart)))
          .get()?.n ?? 0
      );
    }
    return (
      db
        .select({ n: count() })
        .from(sends)
        .where(and(eq(sends.workspaceId, workspaceId), eq(sends.mode, "live"), gte(sends.sentAt, monthStart)))
        .get()?.n ?? 0
    );
  }

  return {
    countUsers,
    getUserById,
    getUserByEmail,
    insertUser,
    insertSession,
    getSessionByTokenHash,
    listSessions,
    deleteSessionByTokenHash,
    updateSessionWorkspace,
    insertWorkspaceMember,
    getWorkspaceMember,
    listWorkspaceMembersForUser,
    getWorkspacePlan,
    upsertWorkspacePlan,
    countMonthlyPlanUsage,
  };
}
