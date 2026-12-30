import { AsyncLocalStorage } from "node:async_hooks";

export const DEFAULT_WORKSPACE_ID = "default";
export const WORKSPACE_COOKIE = "gtm_workspace";
export const WORKSPACE_SLUG = /^[a-z0-9-]+$/;

const workspaceAls = new AsyncLocalStorage<string>();
let sessionReader: (() => string | null) | null = null;
let sessionWriter: ((id: string) => void) | null = null;

export function isWorkspaceSlug(value: unknown): value is string {
  return typeof value === "string" && WORKSPACE_SLUG.test(value);
}

/** Registers the SQLite session used when no request override is active. */
export function bindWorkspaceSession(reader: () => string | null, writer: (id: string) => void): void {
  sessionReader = reader;
  sessionWriter = writer;
}

export function runWithWorkspace<T>(workspaceId: string, fn: () => T): T {
  const id = isWorkspaceSlug(workspaceId) ? workspaceId : DEFAULT_WORKSPACE_ID;
  return workspaceAls.run(id, fn);
}

/**
 * Single resolver for the active workspace. Auth in Step 15 plugs in here.
 * Tests and CLI omit cookies and fall back to `default`.
 */
export function getActiveWorkspaceId(): string {
  const fromAls = workspaceAls.getStore();
  if (fromAls && isWorkspaceSlug(fromAls)) return fromAls;
  const fromEnv = process.env.GTM_WORKSPACE_ID?.trim();
  if (fromEnv && isWorkspaceSlug(fromEnv)) return fromEnv;
  const fromSession = sessionReader?.() ?? null;
  if (fromSession && isWorkspaceSlug(fromSession)) return fromSession;
  return DEFAULT_WORKSPACE_ID;
}

export function setActiveWorkspaceId(workspaceId: string): void {
  if (!isWorkspaceSlug(workspaceId)) throw new Error("invalid workspace slug");
  sessionWriter?.(workspaceId);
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
