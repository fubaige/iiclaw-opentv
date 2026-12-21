/**
 * iiclaw (sub-site) backend implementation, exposed under the same function
 * names as the legacy OpenDesign provider. `opendesign.ts` dispatches here
 * when the active account backend is `iiclaw` (the default).
 */
import { AsyncLocalStorage } from 'node:async_hooks';
import { draftScope } from '../../shared/canvas-drafts.ts';
import { brandApiUrl } from '../../shared/brand-runtime.ts';
import type {
  AccountStatus,
  ModelCatalogWarning,
  ModelDescriptor,
  ModelModality,
  VideoOrder,
} from '../../shared/types.ts';
import { MissingProviderCredentialsError } from './errors.ts';
import {
  authorizationUrl as accountAuthorizationUrl,
  cancelPendingLogin as accountCancelPendingLogin,
  getOpenTvAccountStatus,
  getCachedOpenTvUserId,
  fetchOpenTvUsage,
  iclawAccountDir,
  isLoginPending as accountIsLoginPending,
  openTvFetchJson,
  resolveOpenTvSession,
  revokeOpenTvSession,
  startOpenTvLogin,
} from './iiclaw-account.ts';
import {
  buildOpenTvWorkspaceHeaders,
  fetchOpenTvMediaQuote,
  generateOpenTvAudio,
  generateOpenTvImage,
  generateOpenTvText,
  generateOpenTvVideo,
  getOpenTvAgentLinkProfile,
  getOpenTvAgentSessionIdentity,
  listOpenTvModelsDetailed,
  recoverOpenTvVideo,
  validateOpenTvSpeechVoice,
} from './iiclaw-media.ts';

export interface GetAccountStatusOptions {
  workspaceId?: string;
  workspaceByUser?: Record<string, string>;
}

export interface StartLoginOptions {
  readonly requireAuthUrl?: boolean;
  readonly attribution?: { hookId?: string; entryId?: string; entryOccurredAt?: string };
  readonly onFinish?: (record: import('./vela-login.ts').AccountLoginFinishRecord) => void;
  readonly accountScope?: GetAccountStatusOptions;
}

const ACCOUNT_CACHE_TTL_MS = 15_000;
let cached: { fetchedAt: number; token?: string; status: AccountStatus } | null = null;
let epoch = 0;
let lastLoginError: string | undefined;

const workflowAccount = new AsyncLocalStorage<() => Promise<AccountStatus>>();

export function hasWorkflowAccount(): boolean {
  return workflowAccount.getStore() !== undefined;
}

export function getOpenDesignCacheEpoch(): number {
  return epoch;
}

export function clearOpenDesignCaches(): void {
  epoch += 1;
  cached = null;
}

export function invalidateOpenDesignStatusCache(): void {
  if (cached) cached = { ...cached, fetchedAt: 0 };
}

export function buildOpenDesignWorkspaceHeaders(workspaceId?: string): Record<string, string> {
  return buildOpenTvWorkspaceHeaders(workspaceId);
}

export function getCachedAccountUserId(): string | null {
  return getCachedOpenTvUserId();
}

export function sharedOpenDesignCredentialsDir(): string {
  return iclawAccountDir();
}

export async function resolveVelaBinary(): Promise<string | null> {
  return null;
}

export function buildVelaEnv(): NodeJS.ProcessEnv {
  return { ...process.env };
}

export async function endpointMismatchAccountStatus(): Promise<AccountStatus | null> {
  return null;
}

export async function withWorkflowAccount<T>(
  options: GetAccountStatusOptions,
  expectedScope: string | undefined,
  run: () => Promise<T>,
): Promise<T> {
  if (hasWorkflowAccount()) return run();
  const status = await getAccountStatus(false, options);
  if (expectedScope && expectedScope !== 'local' && (!status.signedIn || status.accountScope !== expectedScope)) {
    throw new MissingProviderCredentialsError('Account changed before submission.');
  }
  return workflowAccount.run(async () => status, run);
}

export async function getAccountStatus(forceRefresh = false, _options?: GetAccountStatusOptions): Promise<AccountStatus> {
  const bound = workflowAccount.getStore();
  if (bound && !forceRefresh) return bound();
  const session = await resolveOpenTvSession();
  const token = session?.token;
  if (!forceRefresh && cached && cached.token === token && Date.now() - cached.fetchedAt < ACCOUNT_CACHE_TTL_MS) {
    return cached.status;
  }
  const status = await getOpenTvAccountStatus(forceRefresh);
  cached = { fetchedAt: Date.now(), token, status };
  return status;
}

export async function getAccountBalanceUsd(): Promise<number | null> {
  return null;
}

export async function getRechargeCredentials(): Promise<{ apiUrl: string; token: string; userId?: string }> {
  const session = await resolveOpenTvSession();
  if (!session?.token) throw Object.assign(new Error('Sign in to the site to recharge.'), { status: 401 });
  return { apiUrl: brandApiUrl(), token: session.token, userId: session.userId };
}

export async function getOpenDesignBearer(_options?: GetAccountStatusOptions, expectedScope?: string, _generation = false) {
  const session = await resolveOpenTvSession();
  if (!session?.token) return null;
  const status = cached?.token === session.token ? cached.status : await getAccountStatus(false, _options);
  if (!status.signedIn) return null;
  if (expectedScope && expectedScope !== 'local' && status.accountScope !== expectedScope) return null;
  return {
    token: session.token,
    apiUrl: brandApiUrl(),
    email: session.username,
    userId: session.userId,
    workspaceId: 'personal',
  };
}

export async function getAgentLinkProfile() {
  return getOpenTvAgentLinkProfile();
}

export async function getAgentSessionIdentity() {
  return getOpenTvAgentSessionIdentity();
}

export async function localCanvasDraftScope() {
  const session = await resolveOpenTvSession();
  if (!session) return draftScope({ signedIn: false });
  return draftScope({ signedIn: true, userId: session.userId, workspaceId: 'personal' });
}

export function authorizationUrl(value?: string): string | undefined {
  return accountAuthorizationUrl(value);
}

export function isLoginPending(): boolean {
  return accountIsLoginPending();
}

export async function cancelPendingLogin(loginId?: string): Promise<void> {
  await accountCancelPendingLogin(loginId);
}

export async function startLogin(_options?: StartLoginOptions): Promise<AccountStatus> {
  try {
    const login = await startOpenTvLogin();
    lastLoginError = undefined;
    return {
      mode: 'byok',
      signedIn: false,
      connectorInstalled: true,
      loginPending: true,
      loginId: login.id,
      ...(login.verificationUrl ? { authUrl: login.verificationUrl } : {}),
      checkedAt: new Date().toISOString(),
    };
  } catch (error: any) {
    lastLoginError = /network/i.test(String(error?.message || '')) ? 'network_error' : 'runtime';
    return {
      mode: 'byok',
      signedIn: false,
      connectorInstalled: true,
      loginError: lastLoginError as AccountStatus['loginError'],
      error: error?.message || String(error),
      checkedAt: new Date().toISOString(),
    };
  }
}

export async function logoutOpenDesign(): Promise<AccountStatus> {
  await revokeOpenTvSession();
  clearOpenDesignCaches();
  return getAccountStatus(true);
}

export async function getAccountUsage(query: import('./iiclaw-account.ts').OpenTvUsageQuery = {}): Promise<Record<string, any>> {
  const session = await resolveOpenTvSession();
  if (!session?.token) throw Object.assign(new Error('Sign in to the site to view usage records.'), { status: 401 });
  const data = await fetchOpenTvUsage(session, query);
  if (!data) throw Object.assign(new Error('Usage records are unavailable right now.'), { status: 502 });
  return { ...data, source: 'iiclaw', currency: 'points' };
}

export async function fetchOpenDesignJson(url: string, token: string, options: { method?: 'GET' | 'POST'; body?: unknown; signal?: AbortSignal } = {}) {
  const res = await openTvFetchJson(url, token, { method: options.method, body: options.body, signal: options.signal, timeoutMs: 10_000 });
  if (res.networkError) return { ok: false, status: 0, networkError: true as const, errorData: undefined };
  if (!res.ok) return { ok: false, status: res.status, errorData: res.data };
  return { ok: true, status: res.status, data: res.data, errorData: undefined };
}

export async function fetchPublicGoCatalog(): Promise<string> {
  const res = await openTvFetchJson(`${brandApiUrl()}/api/public/site-config`, '', { timeoutMs: 6000 });
  if (!res.ok) throw new Error('Site catalog unavailable');
  return JSON.stringify(res.data ?? {});
}

export async function listOpenDesignModelsWithWarnings(forceRefresh = false, modality?: ModelModality, _options?: GetAccountStatusOptions, _signal?: AbortSignal): Promise<{ models: ModelDescriptor[]; warnings: ModelCatalogWarning[] }> {
  return listOpenTvModelsDetailed(forceRefresh, modality);
}

export async function listOpenDesignModels(forceRefresh = false, modality?: ModelModality, options?: GetAccountStatusOptions): Promise<ModelDescriptor[]> {
  const { models } = await listOpenDesignModelsWithWarnings(forceRefresh, modality, options);
  return models;
}

export async function listOpenDesignTextModels(refresh = false, _signal?: AbortSignal, options?: GetAccountStatusOptions): Promise<ModelDescriptor[]> {
  return listOpenDesignModels(refresh, 'text', options);
}

export async function fetchExactMediaUsd(auth: { token: string }, spec: { model: string; resolution: string } & Record<string, unknown>) {
  return fetchOpenTvMediaQuote(auth, spec);
}

export async function generateOpenDesignImage(opts: any) {
  return generateOpenTvImage(opts);
}

export async function generateOpenDesignVideo(opts: any) {
  return generateOpenTvVideo(opts);
}

export async function recoverOpenDesignVideo(order: VideoOrder, _scope: unknown, update: (status: 'succeeded' | 'failed' | 'pending', cost?: number) => Promise<void>) {
  return recoverOpenTvVideo(order, _scope, update);
}

export async function generateOpenDesignAudio(opts: any) {
  return generateOpenTvAudio(opts);
}

export async function validateOpenDesignSpeechVoice(model: ModelDescriptor, requested: string | undefined, options: GetAccountStatusOptions, signal?: AbortSignal) {
  return validateOpenTvSpeechVoice(model, requested, options, signal);
}

export async function generateOpenDesignText(opts: any) {
  return generateOpenTvText(opts);
}
