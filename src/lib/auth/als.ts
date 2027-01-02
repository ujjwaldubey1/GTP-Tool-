import { AsyncLocalStorage } from "node:async_hooks";

export type AuthIdentity = { userId: number; sessionId: number; workspaceId: string };

const globalAuth = globalThis as typeof globalThis & { __gtmAuthAls?: AsyncLocalStorage<AuthIdentity> };

function authAls(): AsyncLocalStorage<AuthIdentity> {
  globalAuth.__gtmAuthAls ??= new AsyncLocalStorage<AuthIdentity>();
  return globalAuth.__gtmAuthAls;
}

export function runWithAuth<T>(identity: AuthIdentity, fn: () => T): T {
  return authAls().run(identity, fn);
}

export function enterAuth(identity: AuthIdentity): void {
  authAls().enterWith(identity);
}

export function getAuthIdentity(): AuthIdentity | null {
  return authAls().getStore() ?? null;
}

export function clearAuthIdentity(): void {
  authAls().enterWith(undefined as unknown as AuthIdentity);
}
