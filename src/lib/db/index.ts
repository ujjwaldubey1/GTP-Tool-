import path from "node:path";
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

/** Opens a database and applies any pending migrations. */
export function openStore(dbPath: string = resolveDbPath()): Store {
  const connection = openConnection(dbPath);
  try {
    connection.migrate();
  } catch (error) {
    connection.close();
    throw error;
  }
  return {
    repo: createRepository(connection),
    path: dbPath,
    demo: isDemoPath(dbPath),
    close: connection.close,
  };
}

const globalStore = globalThis as typeof globalThis & { __gtmStore?: Store };

export function getStore(): Store {
  globalStore.__gtmStore ??= openStore();
  return globalStore.__gtmStore;
}
