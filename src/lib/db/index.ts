import path from "node:path";
import { bindWorkspaceSession } from "../workspace/context";
import { DEMO_DB_PATH, isDemoPath, openConnection, resolveDbPath, SANDBOX_DB_PATH } from "./client";
import { createRepository, type Repository } from "./repository";

export type { Context, MutationResult, Repository } from "./repository";
export type {
  Account,
  Approval,
  Draft,
  InboundLead,
  WebhookDelivery,
  WeeklyMetrics,
  Reply,
  Send,
  EnrichmentAttempt,
  EventLogEntry,
  OutreachOpportunity,
  Person,
  ProviderRawLog,
  Run,
  Signal,
  Suppression,
  Workspace,
  EnrichmentCacheRow,
  WorkspaceSecretRow,
  ApiUsageLog,
} from "./schema";

export { DEMO_DB_PATH, SANDBOX_DB_PATH };

/** Live sending is never allowed on the demo or sandbox databases. */
export function isTestDataset(dbPath: string): boolean {
  return isDemoPath(dbPath) || path.resolve(dbPath) === path.resolve(SANDBOX_DB_PATH);
}

export type Store = {
  repo: Repository;
  path: string;
  demo: boolean;
  close: () => void;
};

function bindStoreSession(repo: Repository): void {
  bindWorkspaceSession(
    () => repo.readPersistedWorkspaceId(),
    (id) => repo.writePersistedWorkspaceId(id),
  );
}

/** Opens a database and applies any pending migrations. */
export function openStore(dbPath: string = resolveDbPath()): Store {
  const connection = openConnection(dbPath);
  try {
    connection.migrate();
  } catch (error) {
    connection.close();
    throw error;
  }
  const repo = createRepository(connection);
  bindStoreSession(repo);
  return {
    repo,
    path: dbPath,
    demo: isDemoPath(dbPath),
    close: () => {
      bindWorkspaceSession(
        () => null,
        () => undefined,
      );
      connection.close();
    },
  };
}

const globalStore = globalThis as typeof globalThis & { __gtmStore?: Store };

export function getStore(): Store {
  const current = globalStore.__gtmStore;
  if (current && (typeof current.repo.listWorkspaces !== "function" || typeof current.repo.listApiUsageLogs !== "function")) {
    try {
      current.close();
    } catch {
      // The previous process store may already be closed after HMR.
    }
    globalStore.__gtmStore = undefined;
  }
  globalStore.__gtmStore ??= openStore();
  bindStoreSession(globalStore.__gtmStore.repo);
  return globalStore.__gtmStore;
}
