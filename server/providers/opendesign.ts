/**
 * OpenTV account / model gateway entry point.
 *
 * Delegates to the active backend:
 *   - `iiclaw` (default): sub-site `/api/opentv/*` gateway (`iiclaw-*` files)
 *   - `opendesign`: original OpenDesign Vela/AMR implementation (`opendesign-legacy.ts`)
 *
 * Keeping this module's exports identical to the legacy one means all existing
 * callers, tests and persisted `opendesign:*` model ids keep working while the
 * official backend can be switched at runtime.
 */
import * as legacy from './opendesign-legacy.ts';
import * as iiclaw from './account-iiclaw-facade.ts';
import { backendForProviderId, getAccountBackend, withAccountBackend } from './account-backend.ts';
import type { GetAccountStatusOptions, StartLoginOptions } from './account-iiclaw-facade.ts';
import type { ModelDescriptor } from '../../shared/types.ts';

export type { GetAccountStatusOptions, StartLoginOptions } from './account-iiclaw-facade.ts';
export type { BeforeVideoDispatch, VideoQueueStateEvent, VideoReceipt } from './opendesign-legacy.ts';
export type OpenDesignChatMessage = import('./opendesign-legacy.ts').OpenDesignChatMessage;
export type OpenDesignContentPart = import('./opendesign-legacy.ts').OpenDesignContentPart;
export {
  normalizeOpenDesignRow,
  buildOpenDesignImagePayload,
  buildOpenDesignVideoPayload,
  dedupeOpenDesignVideoReferenceImages,
  deriveOpenDesignUploadKeys,
  parseOpenDesignWorkspacesPayload,
  parseOpenDesignBillingSnapshot,
  parseOpenDesignBillingSummary,
  parseOpenDesignDescriptionPrice,
  extractUpstreamCostUsd,
  parseUnknownRequestState,
  createOpenDesignTaskFailureError,
  resolveUpstreamPollProgress,
  OpenDesignMediaError,
  VideoSubmissionUnknownError,
  WorkspaceUnavailableError,
} from './opendesign-legacy.ts';

const active = () => (getAccountBackend() === 'opendesign' ? legacy : iiclaw);

export const OPENDESIGN_API_URL: string = legacy.OPENDESIGN_API_URL;
export const OPENDESIGN_MODELS_PATH = '/api/opentv/models';
export const OPENDESIGN_WORKSPACES_PATH = '/api/opentv/workspaces';
export const OPENDESIGN_BILLING_SUMMARY_PATH = '/api/opentv/balance';
export const OPENDESIGN_WORKSPACE_HEADER = 'x-vela-workspace-id';

export function resolveAmrProfile() {
  return legacy.resolveAmrProfile();
}

export function hasWorkflowAccount(): boolean {
  return active().hasWorkflowAccount();
}

export function getOpenDesignCacheEpoch(): number {
  return active().getOpenDesignCacheEpoch();
}

export function clearOpenDesignCaches(): void {
  legacy.clearOpenDesignCaches();
  iiclaw.clearOpenDesignCaches();
}

export function invalidateOpenDesignStatusCache(workspaceId?: string): void {
  legacy.invalidateOpenDesignStatusCache(workspaceId);
  iiclaw.invalidateOpenDesignStatusCache();
}

export function buildOpenDesignWorkspaceHeaders(workspaceId?: string): Record<string, string> {
  return active().buildOpenDesignWorkspaceHeaders(workspaceId);
}

export function getCachedAccountUserId(): string | null {
  return active().getCachedAccountUserId();
}

export function sharedOpenDesignCredentialsDir(): string {
  return active().sharedOpenDesignCredentialsDir();
}

export function resolveVelaBinary() {
  return active().resolveVelaBinary();
}

export function buildVelaEnv(...args: Parameters<typeof legacy.buildVelaEnv>) {
  return getAccountBackend() === 'opendesign' ? legacy.buildVelaEnv(...args) : iiclaw.buildVelaEnv();
}

export const desktopAccount = legacy.desktopAccount;

export function endpointMismatchAccountStatus(error: unknown) {
  return getAccountBackend() === 'opendesign' ? legacy.endpointMismatchAccountStatus(error) : Promise.resolve(null);
}

export function withWorkflowAccount<T>(options: any, expectedScope: string | undefined, run: () => Promise<T>, currentSelection?: any): Promise<T> {
  return getAccountBackend() === 'opendesign'
    ? legacy.withWorkflowAccount(options, expectedScope, run, currentSelection)
    : iiclaw.withWorkflowAccount(options, expectedScope, run);
}

export function getAccountStatus(forceRefresh?: boolean, options?: any) {
  return active().getAccountStatus(forceRefresh, options);
}

export function getAccountBalanceUsd(options?: any, expectedScope?: string) {
  return active().getAccountBalanceUsd(options, expectedScope);
}

export function getRechargeCredentials(expectedScope: string) {
  return getAccountBackend() === 'opendesign' ? legacy.getRechargeCredentials(expectedScope) : iiclaw.getRechargeCredentials();
}

export function getOpenDesignBearer(options?: any, expectedScope?: string, generation?: boolean) {
  return active().getOpenDesignBearer(options, expectedScope, generation);
}

export function getAgentLinkProfile(options?: GetAccountStatusOptions, generation = false) {
  return getAccountBackend() === 'opendesign'
    ? legacy.getAgentLinkProfile(options, generation)
    : iiclaw.getAgentLinkProfile();
}

export function getAgentSessionIdentity(options?: GetAccountStatusOptions) {
  return getAccountBackend() === 'opendesign'
    ? legacy.getAgentSessionIdentity(options)
    : iiclaw.getAgentSessionIdentity();
}

export function localCanvasDraftScope(options?: any) {
  return active().localCanvasDraftScope(options);
}

export function authorizationUrl(value?: string): string | undefined {
  return active().authorizationUrl(value);
}

export function cancelPendingLogin(loginId?: string): Promise<void> {
  return active().cancelPendingLogin(loginId);
}

export function isLoginPending(): boolean {
  const legacyPending = legacy.isLoginPending();
  if (legacyPending) return true;
  return iiclaw.isLoginPending();
}

export async function startLogin(options?: StartLoginOptions) {
  return getAccountBackend() === 'opendesign' ? legacy.startLogin(options) : iiclaw.startLogin(options);
}

export function logoutOpenDesign() {
  return active().logoutOpenDesign();
}

/** Provider-scoped login/cancel/logout so each account can be managed independently. */
export function startLoginForProvider(providerId: string, options?: StartLoginOptions) {
  return withAccountBackend(backendForProviderId(providerId) ?? getAccountBackend(), () => startLogin(options));
}

export function cancelPendingLoginForProvider(providerId?: string, loginId?: string) {
  const backend = backendForProviderId(providerId);
  return backend ? withAccountBackend(backend, () => cancelPendingLogin(loginId)) : cancelPendingLogin(loginId);
}

export function logoutForProvider(providerId: string) {
  return withAccountBackend(backendForProviderId(providerId) ?? getAccountBackend(), () => logoutOpenDesign());
}

export function getAccountStatusForProvider(providerId: string, forceRefresh = false, options?: any) {
  const backend = backendForProviderId(providerId);
  return backend
    ? withAccountBackend(backend, () => getAccountStatus(forceRefresh, options))
    : getAccountStatus(forceRefresh, options);
}

export function listOpenDesignModelsForProvider(providerId: string, forceRefresh = false, modality?: any, options?: any, signal?: AbortSignal) {
  const backend = backendForProviderId(providerId);
  return backend
    ? withAccountBackend(backend, () => listOpenDesignModelsWithWarnings(forceRefresh, modality, options, signal))
    : listOpenDesignModelsWithWarnings(forceRefresh, modality, options, signal);
}

export function fetchOpenDesignJson(url: string, token: string, options: any = {}) {
  return getAccountBackend() === 'opendesign'
    ? legacy.fetchOpenDesignJson(url, token, options)
    : iiclaw.fetchOpenDesignJson(url, token, options);
}

export function fetchPublicGoCatalog() {
  return getAccountBackend() === 'opendesign' ? legacy.fetchPublicGoCatalog() : iiclaw.fetchPublicGoCatalog();
}

export function listOpenDesignModelsWithWarnings(forceRefresh?: boolean, modality?: any, options?: any, signal?: AbortSignal) {
  return active().listOpenDesignModelsWithWarnings(forceRefresh, modality, options, signal);
}

export function listOpenDesignModels(forceRefresh?: boolean, modality?: any, options?: any) {
  return getAccountBackend() === 'opendesign'
    ? legacy.listOpenDesignModels(forceRefresh, modality, options)
    : iiclaw.listOpenDesignModels(forceRefresh, modality, options);
}

export function listOpenDesignTextModels(refresh?: boolean, signal?: AbortSignal, options?: any) {
  return active().listOpenDesignTextModels(refresh, signal, options);
}

export function fetchExactMediaUsd(auth: any, spec: any, expectedScope?: string, requireExact?: boolean) {
  return getAccountBackend() === 'opendesign'
    ? legacy.fetchExactMediaUsd(auth, spec, expectedScope, requireExact)
    : iiclaw.fetchExactMediaUsd(auth, spec);
}

export function generateOpenDesignImage(opts: Parameters<typeof legacy.generateOpenDesignImage>[0]) {
  return getAccountBackend() === 'opendesign'
    ? legacy.generateOpenDesignImage(opts)
    : iiclaw.generateOpenDesignImage(opts);
}

export function generateOpenDesignVideo(opts: import('./opendesign-video-options.ts').OpenDesignVideoOptions) {
  return getAccountBackend() === 'opendesign'
    ? legacy.generateOpenDesignVideo(opts)
    : iiclaw.generateOpenDesignVideo(opts);
}

export function recoverOpenDesignVideo(order: import('../../shared/types.ts').VideoOrder, scope: GetAccountStatusOptions, update: (status: 'succeeded' | 'failed' | 'pending', cost?: number) => Promise<void>) {
  return getAccountBackend() === 'opendesign'
    ? legacy.recoverOpenDesignVideo(order, scope, update)
    : iiclaw.recoverOpenDesignVideo(order, scope, update);
}

export function generateOpenDesignAudio(opts: Parameters<typeof legacy.generateOpenDesignAudio>[0]) {
  return getAccountBackend() === 'opendesign'
    ? legacy.generateOpenDesignAudio(opts)
    : iiclaw.generateOpenDesignAudio(opts);
}

export function validateOpenDesignSpeechVoice(model: ModelDescriptor, requested: string | undefined, options: GetAccountStatusOptions, signal?: AbortSignal) {
  return getAccountBackend() === 'opendesign'
    ? legacy.validateOpenDesignSpeechVoice(model, requested, options, signal)
    : iiclaw.validateOpenDesignSpeechVoice(model, requested, options, signal);
}

export function generateOpenDesignText(opts: Parameters<typeof legacy.generateOpenDesignText>[0]) {
  return getAccountBackend() === 'opendesign'
    ? legacy.generateOpenDesignText(opts)
    : iiclaw.generateOpenDesignText(opts);
}

/** Consumption records for the active account backend. */
export function getAccountUsage(query: import('./iiclaw-account.ts').OpenTvUsageQuery = {}) {
  return iiclaw.getAccountUsage(query);
}

export function getLegacyAccountUsage(query: import('./iiclaw-account.ts').OpenTvUsageQuery = {}) {
  return legacy.getAccountUsage(query);
}
