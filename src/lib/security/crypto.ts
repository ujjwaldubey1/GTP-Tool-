import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { getStore, type Repository } from "../db";
import { getActiveWorkspaceId } from "../workspace/context";
import { BYOK_KEY_NAMES, isByokKeyName, last4Of, type ByokKeyName, type SecretSource, type WorkspaceSecretStatus } from "./keys";

export { BYOK_KEY_NAMES, type ByokKeyName, type SecretSource, type WorkspaceSecretStatus };

const IV_BYTES = 12;
const TAG_BYTES = 16;

export class EncryptionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "EncryptionError";
  }
}

type SecretOptions = { repo?: Repository; env?: Record<string, string | undefined>; actor?: string };

function envOf(options?: SecretOptions): Record<string, string | undefined> {
  return options?.env ?? process.env;
}

function repoOf(options?: SecretOptions): Repository {
  return options?.repo ?? getStore().repo;
}

function parseEncryptionKey(raw: string | undefined): Buffer | null {
  const value = raw?.trim();
  if (!value) return null;
  if (/^[0-9a-fA-F]{64}$/.test(value)) return Buffer.from(value, "hex");
  try {
    const decoded = Buffer.from(value, "base64");
    if (decoded.length === 32) return decoded;
  } catch {
    return null;
  }
  return null;
}

export function isEncryptionConfigured(env: Record<string, string | undefined> = process.env): boolean {
  return parseEncryptionKey(env.APP_ENCRYPTION_KEY) !== null;
}

function requireKey(env: Record<string, string | undefined>): Buffer {
  const key = parseEncryptionKey(env.APP_ENCRYPTION_KEY);
  if (!key) throw new EncryptionError("APP_ENCRYPTION_KEY is missing or invalid. Refusing to store plaintext secrets.");
  return key;
}

export function encryptSecret(plaintext: string, env: Record<string, string | undefined> = process.env): string {
  const key = requireKey(env);
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const ciphertext = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1.${iv.toString("base64")}.${tag.toString("base64")}.${ciphertext.toString("base64")}`;
}

export function decryptSecret(encoded: string, env: Record<string, string | undefined> = process.env): string {
  const key = requireKey(env);
  const parts = encoded.split(".");
  if (parts.length !== 4 || parts[0] !== "v1") throw new EncryptionError("stored secret is not a valid AES-256-GCM payload");
  const iv = Buffer.from(parts[1], "base64");
  const tag = Buffer.from(parts[2], "base64");
  const ciphertext = Buffer.from(parts[3], "base64");
  if (iv.length !== IV_BYTES || tag.length !== TAG_BYTES) throw new EncryptionError("stored secret is not a valid AES-256-GCM payload");
  const decipher = createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString("utf8");
}

export function getWorkspaceSecret(workspaceId: string, keyName: string, options: SecretOptions = {}): string | null {
  const env = envOf(options);
  const repo = repoOf(options);
  if (isByokKeyName(keyName) && isEncryptionConfigured(env)) {
    const row = repo.getWorkspaceSecretRow(workspaceId, keyName);
    if (row) {
      try {
        const value = decryptSecret(row.encryptedValue, env).trim();
        if (value) return value;
      } catch {
        repo.logFailure({ actor: options.actor ?? "system" }, "brain", "secret.decrypt", new Error(`could not decrypt ${keyName}`));
      }
    }
  }
  const fallback = env[keyName]?.trim();
  return fallback || null;
}

export function listWorkspaceSecretStatuses(workspaceId: string, options: SecretOptions = {}): WorkspaceSecretStatus[] {
  const env = envOf(options);
  const repo = repoOf(options);
  const rows = new Map(repo.listWorkspaceSecretRows(workspaceId).map((row) => [row.keyName, row]));
  return BYOK_KEY_NAMES.map((keyName) => {
    const row = rows.get(keyName);
    if (row) {
      return { keyName, configured: true, source: "byok" as const, last4: row.last4, updatedAt: row.updatedAt };
    }
    const envValue = env[keyName]?.trim();
    if (envValue) {
      return { keyName, configured: true, source: "env" as const, last4: last4Of(envValue), updatedAt: null };
    }
    return { keyName, configured: false, source: "none" as const, last4: null, updatedAt: null };
  });
}

export function saveWorkspaceSecret(workspaceId: string, keyName: string, plaintext: string, options: SecretOptions = {}): WorkspaceSecretStatus {
  const env = envOf(options);
  if (!isEncryptionConfigured(env)) {
    throw new EncryptionError("APP_ENCRYPTION_KEY is missing or invalid. Refusing to store plaintext secrets.");
  }
  if (!isByokKeyName(keyName)) throw new EncryptionError("unsupported key name");
  const value = plaintext.trim();
  if (!value) throw new EncryptionError("secret value is required");
  const repo = repoOf(options);
  if (!repo.getWorkspace(workspaceId)) throw new EncryptionError("workspace not found");
  repo.upsertWorkspaceSecret(
    { workspaceId, keyName, encryptedValue: encryptSecret(value, env), last4: last4Of(value) },
    { actor: options.actor ?? "operator" },
  );
  return listWorkspaceSecretStatuses(workspaceId, options).find((row) => row.keyName === keyName)!;
}

export function clearWorkspaceSecret(workspaceId: string, keyName: string, options: SecretOptions = {}): void {
  if (!isByokKeyName(keyName)) throw new EncryptionError("unsupported key name");
  repoOf(options).deleteWorkspaceSecret(workspaceId, keyName, { actor: options.actor ?? "operator" });
}

/** Overlay BYOK secrets onto an env map. Explicit env values stay unless BYOK is configured. */
export function overlayWorkspaceSecrets(
  env: Record<string, string | undefined>,
  options: SecretOptions & { workspaceId?: string } = {},
): Record<string, string | undefined> {
  const repo = options.repo;
  if (!repo) return { ...env };
  const workspaceId = options.workspaceId ?? getActiveWorkspaceId();
  const next = { ...env };
  for (const keyName of BYOK_KEY_NAMES) {
    const secret = getWorkspaceSecret(workspaceId, keyName, { repo, env });
    if (secret) next[keyName] = secret;
  }
  return next;
}

export function providerSource(status: WorkspaceSecretStatus): SecretSource | "dry-run" {
  return status.configured ? status.source : "dry-run";
}
