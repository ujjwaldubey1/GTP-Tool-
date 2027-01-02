import { createHash, timingSafeEqual } from "node:crypto";
import { getStore, type Repository, type Session, type User } from "../db";
import { DEFAULT_WORKSPACE_ID, runWithWorkspace } from "../workspace/context";
import { enterAuth } from "./als";
import { isAuthEnabled } from "./config";
import { decodeSessionCookie, encodeSessionCookie, newSessionToken, SESSION_COOKIE, SESSION_TTL_MS, sessionCookieOptions } from "./cookie";

export class AuthError extends Error {
  constructor(
    message: string,
    readonly status: 401 | 403,
    readonly code: string,
  ) {
    super(message);
    this.name = "AuthError";
  }
}

export type AuthSession = {
  user: User;
  session: Session;
  token: string;
  workspaceId: string;
};

type SessionOptions = { repo?: Repository; now?: Date };

let memoryCookie: string | null = null;

export function hashSessionToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

function repoOf(options?: SessionOptions): Repository {
  return options?.repo ?? getStore().repo;
}

function hashesEqual(left: string, right: string): boolean {
  const a = Buffer.from(left, "hex");
  const b = Buffer.from(right, "hex");
  return a.length === b.length && a.length === 32 && timingSafeEqual(a, b);
}

async function writeCookie(token: string): Promise<void> {
  const value = encodeSessionCookie(token);
  memoryCookie = value;
  try {
    const { cookies } = await import("next/headers");
    const jar = await cookies();
    jar.set(SESSION_COOKIE, value, sessionCookieOptions());
  } catch {
    // CLI and tests have no cookie store.
  }
}

async function clearCookie(): Promise<void> {
  memoryCookie = null;
  try {
    const { cookies } = await import("next/headers");
    const jar = await cookies();
    jar.set(SESSION_COOKIE, "", { ...sessionCookieOptions(), maxAge: 0 });
  } catch {
    // CLI and tests have no cookie store.
  }
}

export async function readSessionCookie(): Promise<string | null> {
  try {
    const { cookies } = await import("next/headers");
    const jar = await cookies();
    const fromJar = decodeSessionCookie(jar.get(SESSION_COOKIE)?.value);
    if (fromJar) return fromJar;
  } catch {
    // CLI and tests have no cookie store.
  }
  return decodeSessionCookie(memoryCookie);
}

function expiresAt(now: Date): string {
  return new Date(now.getTime() + SESSION_TTL_MS).toISOString();
}

function resolveWorkspaceId(repo: Repository, userId: number, preferred: string | null): string {
  const memberships = repo.listWorkspaceMembersForUser(userId);
  if (preferred && memberships.some((row) => row.workspaceId === preferred)) return preferred;
  return memberships[0]?.workspaceId ?? DEFAULT_WORKSPACE_ID;
}

export async function createSession(userId: number, options: SessionOptions & { workspaceId?: string | null } = {}): Promise<AuthSession> {
  const repo = repoOf(options);
  const user = repo.getUserById(userId);
  if (!user) throw new AuthError("Unauthorized", 401, "unauthorized");
  const token = newSessionToken();
  const workspaceId = resolveWorkspaceId(repo, userId, options.workspaceId ?? null);
  const session = runWithWorkspace(workspaceId, () =>
    repo.insertSession(
      { userId, tokenHash: hashSessionToken(token), activeWorkspaceId: workspaceId, expiresAt: expiresAt(options.now ?? new Date()) },
      { actor: user.email },
    ),
  );
  await writeCookie(token);
  enterAuth({ userId, sessionId: session.id, workspaceId });
  return { user, session, token, workspaceId };
}

export function getSessionFromToken(token: string | null, options: SessionOptions = {}): AuthSession | null {
  if (!token) return null;
  const repo = repoOf(options);
  const tokenHash = hashSessionToken(token);
  const session = repo.getSessionByTokenHash(tokenHash);
  if (!session || !hashesEqual(session.tokenHash, tokenHash)) return null;
  const now = (options.now ?? new Date()).toISOString();
  if (session.expiresAt <= now) return null;
  const user = repo.getUserById(session.userId);
  if (!user) return null;
  const workspaceId = resolveWorkspaceId(repo, user.id, session.activeWorkspaceId);
  return { user, session, token, workspaceId };
}

export async function getSessionFromCookies(options: SessionOptions = {}): Promise<AuthSession | null> {
  const token = await readSessionCookie();
  return getSessionFromToken(token, options);
}

export async function revokeSession(options: SessionOptions = {}): Promise<void> {
  const token = await readSessionCookie();
  if (token) {
    const repo = repoOf(options);
    const hash = hashSessionToken(token);
    if (repo.getSessionByTokenHash(hash)) repo.deleteSessionByTokenHash(hash, { actor: "session" });
  }
  await clearCookie();
}

export function assertWorkspaceAccess(userId: number, workspaceId: string, options: SessionOptions = {}): void {
  const repo = repoOf(options);
  if (repo.getWorkspaceMember(workspaceId, userId)) return;
  try {
    runWithWorkspace(repo.getWorkspace(workspaceId) ? workspaceId : DEFAULT_WORKSPACE_ID, () => {
      repo.recordDecision(
        {
          entityType: "run",
          action: "workspace_access_denied",
          outcome: "rejected",
          reason: "cross-tenant workspace access denied",
          details: { userId, workspaceId },
        },
        { actor: `user:${userId}` },
      );
    });
  } catch {
    // Denial still stands if logging fails.
  }
  throw new AuthError("Forbidden", 403, "workspace_access_denied");
}

export async function requireSession(options: SessionOptions = {}): Promise<AuthSession> {
  const auth = await getSessionFromCookies(options);
  if (!auth) {
    try {
      repoOf(options).recordDecision(
        { entityType: "run", action: "auth_required", outcome: "rejected", reason: "missing or expired session" },
        { actor: "anonymous" },
      );
    } catch {
      // 401 still stands.
    }
    throw new AuthError("Unauthorized", 401, "unauthorized");
  }
  enterAuth({ userId: auth.user.id, sessionId: auth.session.id, workspaceId: auth.workspaceId });
  return auth;
}

export async function applyAuthAndWorkspace(options: SessionOptions = {}): Promise<AuthSession | null> {
  if (!isAuthEnabled()) return null;
  return requireSession(options);
}

export function publicUser(user: User) {
  return { id: user.id, email: user.email, name: user.name };
}

