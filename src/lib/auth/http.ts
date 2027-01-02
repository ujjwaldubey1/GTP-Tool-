import { AuthValidationError, loginUser, logoutUser, signupUser } from "./service";
import { getSessionFromCookies, publicUser } from "./session";
import { getStore } from "../db";

function json(status: number, body: unknown): Response {
  return Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

async function readJson(request: Request): Promise<Record<string, unknown>> {
  try {
    const body = await request.json();
    return body && typeof body === "object" ? (body as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

export async function handleSignupRequest(request: Request): Promise<Response> {
  getStore();
  const body = await readJson(request);
  try {
    const session = await signupUser({
      name: String(body.name ?? ""),
      email: String(body.email ?? ""),
      password: String(body.password ?? ""),
      workspaceName: typeof body.workspaceName === "string" ? body.workspaceName : undefined,
    });
    return json(201, { ok: true, user: publicUser(session.user), workspaceId: session.workspaceId });
  } catch (error) {
    const message = error instanceof AuthValidationError ? error.message : "Could not create account";
    return json(400, { ok: false, error: message });
  }
}

export async function handleLoginRequest(request: Request): Promise<Response> {
  getStore();
  const body = await readJson(request);
  try {
    const session = await loginUser({ email: String(body.email ?? ""), password: String(body.password ?? "") });
    return json(200, { ok: true, user: publicUser(session.user), workspaceId: session.workspaceId });
  } catch (error) {
    const message = error instanceof AuthValidationError ? error.message : "Invalid email or password";
    return json(401, { ok: false, error: message });
  }
}

export async function handleLogoutRequest(): Promise<Response> {
  getStore();
  await logoutUser();
  return json(200, { ok: true });
}

export async function handleMeRequest(): Promise<Response> {
  getStore();
  const session = await getSessionFromCookies();
  if (!session) return json(401, { error: "unauthorized" });
  return json(200, { ok: true, user: publicUser(session.user), workspaceId: session.workspaceId });
}
