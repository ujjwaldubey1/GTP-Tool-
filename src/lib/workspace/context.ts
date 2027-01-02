import { AsyncLocalStorage } from "node:async_hooks";
import { isAuthEnabled } from "../auth/config";
import { getAuthIdentity } from "../auth/als";

export const DEFAULT_WORKSPACE_ID = "default";
export const WORKSPACE_COOKIE = "gtm_workspace";
export const WORKSPACE_SLUG = /^[a-z0-9-]+$/;

type WorkspaceSessionBind = {
  reader: (() => string | null) | null;
  writer: ((id: string) => void) | null;
};

const globalWorkspace = globalThis as typeof globalThis & {
  __gtmWorkspaceAls?: AsyncLocalStorage<string>;
  __gtmWorkspaceSession?: WorkspaceSessionBind;
};

function workspaceAls(): AsyncLocalStorage<string> {
  globalWorkspace.__gtmWorkspaceAls ??= new AsyncLocalStorage<string>();
  return globalWorkspace.__gtmWorkspaceAls;
}

function workspaceSession(): WorkspaceSessionBind {
  globalWorkspace.__gtmWorkspaceSession ??= { reader: null, writer: null };
  return globalWorkspace.__gtmWorkspaceSession;
}

export function setRequestWorkspaceId(workspaceId: string): void {
  if (!isWorkspaceSlug(workspaceId)) throw new Error("invalid workspace slug");
  enterWorkspace(workspaceId);
}

export function isWorkspaceSlug(value: unknown): value is string {
  return typeof value === "string" && WORKSPACE_SLUG.test(value);
}

/** Registers the SQLite session used when no request override is active. */
export function bindWorkspaceSession(reader: () => string | null, writer: (id: string) => void): void {
  const session = workspaceSession();
  session.reader = reader;
  session.writer = writer;
}

export function runWithWorkspace<T>(workspaceId: string, fn: () => T): T {
  const id = isWorkspaceSlug(workspaceId) ? workspaceId : DEFAULT_WORKSPACE_ID;
  return workspaceAls().run(id, fn);
}

export function enterWorkspace(workspaceId: string): void {
  const id = isWorkspaceSlug(workspaceId) ? workspaceId : DEFAULT_WORKSPACE_ID;
  workspaceAls().enterWith(id);
}

/**
 * Single resolver for the active workspace.
 * Auth sessions plug in here: a signed-in user can only resolve a workspace they belong to.
 * Tests and CLI omit cookies and fall back to `default` when AUTH_ENABLED is off.
 */
export function getActiveWorkspaceId(): string {
  const fromAls = workspaceAls().getStore();
  if (fromAls && isWorkspaceSlug(fromAls)) return fromAls;
  const fromAuth = getAuthIdentity()?.workspaceId;
  if (fromAuth && isWorkspaceSlug(fromAuth)) return fromAuth;
  if (isAuthEnabled()) return DEFAULT_WORKSPACE_ID;
  const fromEnv = process.env.GTM_WORKSPACE_ID?.trim();
  if (fromEnv && isWorkspaceSlug(fromEnv)) return fromEnv;
  const fromSession = workspaceSession().reader?.() ?? null;
  if (fromSession && isWorkspaceSlug(fromSession)) return fromSession;
  return DEFAULT_WORKSPACE_ID;
}

export function setActiveWorkspaceId(workspaceId: string): void {
  if (!isWorkspaceSlug(workspaceId)) throw new Error("invalid workspace slug");
  if (isAuthEnabled()) {
    setRequestWorkspaceId(workspaceId);
    return;
  }
  workspaceSession().writer?.(workspaceId);
}

export async function setActiveWorkspaceCookie(workspaceId: string): Promise<void> {
  setActiveWorkspaceId(workspaceId);
  try {
    const { cookies } = await import("next/headers");
    const jar = await cookies();
    jar.set(WORKSPACE_COOKIE, workspaceId, { path: "/", sameSite: "lax", httpOnly: true });
  } catch {
    // CLI and tests have no cookie store.
  }
}

export async function applyActiveWorkspaceFromCookie(): Promise<string> {
  if (isAuthEnabled()) {
    const { getSessionFromCookies } = await import("../auth/session");
    const { enterAuth } = await import("../auth/als");
    const auth = await getSessionFromCookies();
    if (auth) {
      enterAuth({ userId: auth.user.id, sessionId: auth.session.id, workspaceId: auth.workspaceId });
      setRequestWorkspaceId(auth.workspaceId);
      return auth.workspaceId;
    }
    return getActiveWorkspaceId();
  }
  const cookie = await readWorkspaceCookie();
  if (cookie) setActiveWorkspaceId(cookie);
  return getActiveWorkspaceId();
}

export async function readWorkspaceCookie(): Promise<string | null> {
  try {
    const { cookies } = await import("next/headers");
    const jar = await cookies();
    const value = jar.get(WORKSPACE_COOKIE)?.value?.trim() ?? "";
    return isWorkspaceSlug(value) ? value : null;
  } catch {
    return null;
  }
}

/** Runs `fn` inside the signed-in user's workspace when auth is enabled. */
export async function runAsActiveWorkspace<T>(fn: () => T | Promise<T>): Promise<T> {
  const workspaceId = await applyActiveWorkspaceFromCookie();
  return runWithWorkspace(workspaceId, fn);
}
