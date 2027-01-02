import { getStore, type Repository, type User } from "../db";
import { normalizeEmail } from "../domain/normalize";
import { DEFAULT_WORKSPACE_ID, runWithWorkspace } from "../workspace/context";
import { createWorkspaceWithBrain } from "../workspace/service";
import { ensureWorkspacePlan } from "../billing/plans";
import { hashPassword, verifyPassword } from "./password";
import { createSession, revokeSession, type AuthSession } from "./session";

const GENERIC_LOGIN = "Invalid email or password";

export class AuthValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AuthValidationError";
  }
}

export type SignupInput = { name: string; email: string; password: string; workspaceName?: string };
export type AuthOptions = { repo?: Repository; brainRoot?: string };

function repoOf(options?: AuthOptions): Repository {
  return options?.repo ?? getStore().repo;
}

function slugFromEmail(email: string): string {
  const local = email.split("@")[0] ?? "workspace";
  const host = (email.split("@")[1] ?? "workspace").replace(/\./g, "-");
  const slug = `${local}-${host}`.toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 48);
  return slug || "workspace";
}

function uniqueSlug(repo: Repository, base: string): string {
  let slug = base.slice(0, 64);
  let n = 2;
  while (repo.getWorkspace(slug) || slug === DEFAULT_WORKSPACE_ID) {
    slug = `${base.slice(0, 60)}-${n}`;
    n += 1;
  }
  return slug;
}

export async function signupUser(input: SignupInput, options: AuthOptions = {}): Promise<AuthSession> {
  const repo = repoOf(options);
  const name = input.name.trim();
  const email = normalizeEmail(input.email);
  const password = input.password;
  if (!name) throw new AuthValidationError("Name is required");
  if (!email) throw new AuthValidationError("Enter a valid email");
  if (password.length < 8) throw new AuthValidationError("Password must be at least 8 characters");
  if (repo.getUserByEmail(email)) throw new AuthValidationError("Could not create account");

  const firstUser = repo.countUsers() === 0;
  const user = runWithWorkspace(DEFAULT_WORKSPACE_ID, () =>
    repo.insertUser({ email, name, passwordHash: hashPassword(password) }, { actor: email }),
  );

  let workspaceId = DEFAULT_WORKSPACE_ID;
  if (firstUser) {
    runWithWorkspace(DEFAULT_WORKSPACE_ID, () => {
      ensureWorkspacePlan(DEFAULT_WORKSPACE_ID, "byok_pro", { repo, actor: email });
      repo.insertWorkspaceMember({ workspaceId: DEFAULT_WORKSPACE_ID, userId: user.id, role: "owner" }, { actor: email });
    });
  } else {
    const slug = uniqueSlug(repo, slugFromEmail(email));
    const workspaceName = input.workspaceName?.trim() || `${name}'s workspace`;
    createWorkspaceWithBrain(
      {
        slug,
        name: workspaceName,
        productName: workspaceName,
        productUrl: "https://example.com",
        tagline: "Configure this workspace in Onboarding before drafting.",
        icpSegments: "b2b, saas",
        alternatives: "spreadsheets",
      },
      { repo, actor: email, brainRoot: options.brainRoot, switchActive: false },
    );
    runWithWorkspace(slug, () => {
      ensureWorkspacePlan(slug, "free", { repo, actor: email });
      repo.insertWorkspaceMember({ workspaceId: slug, userId: user.id, role: "owner" }, { actor: email });
    });
    workspaceId = slug;
  }

  return runWithWorkspace(workspaceId, () => createSession(user.id, { repo, workspaceId }));
}

export async function loginUser(input: { email: string; password: string }, options: AuthOptions = {}): Promise<AuthSession> {
  const repo = repoOf(options);
  const email = normalizeEmail(input.email) ?? "";
  const user = email ? repo.getUserByEmail(email) : null;
  const ok = verifyPassword(input.password, user?.passwordHash);
  if (!user || !ok) {
    try {
      repo.recordDecision(
        { entityType: "run", action: "login_failed", outcome: "rejected", reason: "invalid email or password" },
        { actor: email || "anonymous" },
      );
    } catch {
      // Keep the generic error.
    }
    throw new AuthValidationError(GENERIC_LOGIN);
  }
  const memberships = repo.listWorkspaceMembersForUser(user.id);
  const workspaceId = memberships[0]?.workspaceId ?? DEFAULT_WORKSPACE_ID;
  return runWithWorkspace(workspaceId, () => createSession(user.id, { repo, workspaceId }));
}

export async function logoutUser(options: AuthOptions = {}): Promise<void> {
  await revokeSession({ repo: options.repo });
}

export function findUserByEmail(email: string, options: AuthOptions = {}): User | null {
  const normalized = normalizeEmail(email);
  return normalized ? repoOf(options).getUserByEmail(normalized) : null;
}
