/**
 * Active account backend selector.
 *
 * The sub-site gateway ("iiclaw official") is the default account backend and
 * sits above OpenDesign in the provider list. OpenDesign's original Vela/AMR
 * implementation is kept intact and can be selected at runtime (provider
 * toggle, or `OPENTV_ACCOUNT_BACKEND=opendesign`).
 *
 * `withAccountBackend` scopes a single call to one backend so both accounts can
 * be queried, signed in and catalogued independently while only the enabled
 * provider is used for generation.
 */
import { AsyncLocalStorage } from 'node:async_hooks';
import { LEGACY_OPENDESIGN_ACCOUNT_VISIBLE } from '../../shared/account-provider.ts';

export type AccountBackend = 'iiclaw' | 'opendesign';

let active: AccountBackend | null = null;
const scoped = new AsyncLocalStorage<AccountBackend>();

export function setAccountBackend(backend: AccountBackend | null): void {
  active = backend;
}

export function getAccountBackend(): AccountBackend {
  if (!LEGACY_OPENDESIGN_ACCOUNT_VISIBLE) return 'iiclaw';
  const local = scoped.getStore();
  if (local) return local;
  if (active) return active;
  const env = (typeof process !== 'undefined' && process.env?.OPENTV_ACCOUNT_BACKEND || '').trim().toLowerCase();
  return env === 'opendesign' ? 'opendesign' : 'iiclaw';
}

export function withAccountBackend<T>(backend: AccountBackend, run: () => T): T {
  return scoped.run(backend, run);
}

export function backendForProviderId(providerId?: string | null): AccountBackend | undefined {
  if (providerId === 'opendesign-account') return LEGACY_OPENDESIGN_ACCOUNT_VISIBLE ? 'opendesign' : 'iiclaw';
  if (providerId === 'iiclaw-official') return 'iiclaw';
  return undefined;
}

export function usingIiclawBackend(): boolean {
  return getAccountBackend() === 'iiclaw';
}
