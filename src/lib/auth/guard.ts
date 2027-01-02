import { NextResponse } from "next/server";
import { redirect } from "next/navigation";
import { getStore } from "../db";
import { getActiveWorkspaceId, setRequestWorkspaceId } from "../workspace/context";
import { isAuthEnabled } from "./config";
import { applyAuthAndWorkspace, assertWorkspaceAccess, AuthError, requireSession, type AuthSession } from "./session";

export async function requirePageSession(): Promise<AuthSession | null> {
  if (!isAuthEnabled()) return null;
  getStore();
  try {
    const auth = await requireSession();
    setRequestWorkspaceId(auth.workspaceId);
    assertWorkspaceAccess(auth.user.id, auth.workspaceId);
    return auth;
  } catch (error) {
    if (error instanceof AuthError && error.status === 401) redirect("/login");
    throw error;
  }
}

export async function requireActionAuth(): Promise<AuthSession | null> {
  if (!isAuthEnabled()) return null;
  const auth = await applyAuthAndWorkspace();
  if (!auth) throw new AuthError("Unauthorized", 401, "unauthorized");
  setRequestWorkspaceId(auth.workspaceId);
  assertWorkspaceAccess(auth.user.id, getActiveWorkspaceId());
  return auth;
}

export async function requireApiAuth(): Promise<AuthSession | Response> {
  if (!isAuthEnabled()) return { user: { id: 0, email: "", name: "", passwordHash: "", createdAt: "" }, session: { id: 0, userId: 0, tokenHash: "", activeWorkspaceId: null, expiresAt: "", createdAt: "" }, token: "", workspaceId: getActiveWorkspaceId() };
  try {
    getStore();
    const auth = await requireSession();
    setRequestWorkspaceId(auth.workspaceId);
    assertWorkspaceAccess(auth.user.id, auth.workspaceId);
    return auth;
  } catch (error) {
    const status = error instanceof AuthError ? error.status : 401;
    return NextResponse.json({ error: status === 403 ? "forbidden" : "unauthorized" }, { status, headers: { "Cache-Control": "no-store" } });
  }
}

export function isAuthResponse(value: AuthSession | Response): value is Response {
  return value instanceof Response;
}
