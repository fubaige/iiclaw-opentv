/**
 * iiclaw / sub-site account adapter.
 *
 * Replaces the OpenDesign Vela device-OAuth flow with the sub-site's
 * `/api/opentv/*` partner gateway:
 *   - device-code login (`/api/opentv/device/code` + `/token`)
 *   - scoped, revocable `otv_` bearer tokens stored encrypted via desktop secrets
 *   - account status / balance / usage mapped onto OpenTV's `AccountStatus`
 *
 * All existing exports of `opendesign.ts` keep their signatures so the rest of
 * the codebase and the persisted `opendesign:*` model ids stay unchanged.
 */
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import visualStylesFallback from '../../shared/visual-styles-fallback.json' with { type: 'json' };
import path from 'node:path';
import os from 'node:os';
import { createHash, randomUUID } from 'node:crypto';
import type { AccountStatus, OpenDesignWorkspaceSummary } from '../../shared/types.ts';
import { API_ENV, desktopEnvironment } from '../../shared/api-environment.ts';
import { resolveIsolatedDesktopHome } from '../config-path.ts';
import { desktopSecrets, openCredential, sealVerified } from './desktop-secrets.ts';
import { readConfigBytes, writePrivateConfig } from './private-config.ts';
import { emitEvent } from '../events.ts';
import { brandApiUrl, getBrand, setRuntimeBrand, type BrandRuntimeConfig } from '../../shared/brand-runtime.ts';
import { MissingProviderCredentialsError } from './errors.ts';

export const IICLAW_WORKSPACE_ID = 'personal';
export const IICLAW_WORKSPACE_NAME = '个人空间';

export interface OpenTvSession {
  token: string;
  tokenId?: string;
  userId: string;
  username: string;
  role?: string;
  scopes: string[];
  expiresAt?: string;
  accountScope?: string;
}

export interface OpenTvDeviceLogin {
  deviceCode: string;
  userCode: string;
  verificationUrl: string;
  intervalMs: number;
  expiresAt: number;
}

interface StoredAccountFile {
  encryptedProfile?: string;
  signedOut?: boolean;
}

const SESSION_FILE = 'iiclaw-account.json';
const SESSION_SCOPE = 'opentv-iiclaw-account-v1';

let sessionCache: OpenTvSession | null | undefined;
let pendingLogin: (OpenTvDeviceLogin & { id: string; stopped: boolean }) | null = null;
let lastLoginError: string | undefined;
let accountScope: string | undefined;
let pollAbort: AbortController | undefined;

export function iclawAccountDir(): string {
  if (desktopEnvironment?.candidate?.velaHome) return desktopEnvironment.candidate.velaHome;
  const isolated = resolveIsolatedDesktopHome(desktopEnvironment);
  if (isolated) return path.join(isolated, 'iiclaw-account');
  const home = (process.platform === 'win32' ? process.env.USERPROFILE : process.env.HOME)?.trim() || os.homedir();
  let brandDir = '.opentv';
  try {
    const slug = getBrand().slug;
    if (slug) brandDir = `.${slug}`;
  } catch { /* fallback */ }
  return path.join(home, brandDir, API_ENV === 'test' ? 'test' : '', 'iiclaw-account');
}

function legacyAccountDirs(): string[] {
  const home = (process.platform === 'win32' ? process.env.USERPROFILE : process.env.HOME)?.trim() || os.homedir();
  return [
    path.join(home, '.opentv', API_ENV === 'test' ? 'test' : 'prod', 'iiclaw-account'),
    path.join(home, '.opentv', API_ENV === 'test' ? 'test' : '', 'iiclaw-account'),
  ].filter((dir) => path.resolve(dir) !== path.resolve(iclawAccountDir()));
}

function sessionPathIn(dir: string): string {
  return path.join(dir, SESSION_FILE);
}

const sessionPath = (): string => path.join(iclawAccountDir(), SESSION_FILE);

function readSessionFrom(file: string): Promise<OpenTvSession | null> {
  const box = desktopSecrets;
  if (box) {
    return readConfigBytes(file).then(async (bytes) => {
      if (!bytes) return null;
      try {
        const record = JSON.parse(bytes.toString('utf8')) as StoredAccountFile;
        if (record?.signedOut) return null;
        if (typeof record?.encryptedProfile !== 'string') return null;
        const decoded = await openCredential<{ profile: OpenTvSession }>(box, record.encryptedProfile, SESSION_SCOPE);
        return decoded?.profile?.token ? decoded.profile : null;
      } catch {
        return null;
      }
    }).catch(() => null);
  }
  return (async () => {
    try {
      const parsed = JSON.parse(await readFile(file, 'utf8')) as StoredAccountFile & { profile?: OpenTvSession };
      if (parsed?.signedOut) return null;
      if (parsed?.profile?.token) return parsed.profile;
    } catch { /* fall through to .plain */ }
    // Unencrypted fallback only when the desktop secret bridge is unavailable (tests / CLI).
    try {
      const raw = await readFile(file + '.plain', 'utf8');
      if (!raw) return null;
      const session = JSON.parse(raw) as OpenTvSession;
      return session?.token ? session : null;
    } catch {
      return null;
    }
  })();
}

async function readSessionFile(): Promise<OpenTvSession | null> {
  const current = await readSessionFrom(sessionPath());
  if (current) return current;
  for (const dir of legacyAccountDirs()) {
    const legacy = await readSessionFrom(sessionPathIn(dir));
    if (legacy) return legacy;
  }
  return null;
}

function hashToken(token: string | undefined): string | undefined {
  return token ? createHash('sha256').update(token).digest('hex').slice(0, 16) : undefined;
}

async function writeSessionFile(session: OpenTvSession | null): Promise<void> {
  const dir = iclawAccountDir();
  await mkdir(dir, { recursive: true });
  if (!session) {
    await writePrivateConfig(sessionPath(), JSON.stringify({ signedOut: true }));
    await rm(sessionPath() + '.plain', { force: true }).catch(() => {});
    return;
  }
  if (desktopSecrets) {
    const encryptedProfile = await sealVerified(desktopSecrets, JSON.stringify({ scope: SESSION_SCOPE, profile: session }));
    await writePrivateConfig(sessionPath(), JSON.stringify({ encryptedProfile }));
    return;
  }
  await writePrivateConfig(sessionPath(), JSON.stringify({ profile: session }));
}

export async function resolveOpenTvSession(force = false): Promise<OpenTvSession | null> {
  if (!force && sessionCache !== undefined) return sessionCache;
  sessionCache = await readSessionFile();
  return sessionCache;
}

function updateAccountScope(_userId: string | undefined, _token: string): string {
  // Keep one scope until login/logout resets it. Media charge checks compare
  // this value against the snapshot taken when the tool was approved.
  accountScope ??= randomUUID();
  return accountScope;
}

/**
 * The account scope used by charge approvals. getOpenTvAccountStatus() assigns
 * this module-level scope; media calls must read the same value instead of a
 * stale copy stored on the session object.
 */
export function currentAccountScope(session: OpenTvSession): string {
  return updateAccountScope(session.userId, session.token);
}

export function openTvRequestHeaders(token: string, workspaceId?: string): Record<string, string> {
  return {
    Authorization: `Bearer ${token}`,
    Accept: 'application/json',
    ...(workspaceId ? { 'x-vela-workspace-id': workspaceId } : {}),
  };
}

/** Fetch JSON from the sub-site gateway. Returns `{ ok, status, data, networkError }`. */
export async function openTvFetchJson(
  url: string,
  token: string,
  options: { method?: string; body?: unknown; timeoutMs?: number; signal?: AbortSignal } = {}
): Promise<{ ok: boolean; status: number; data?: any; networkError?: boolean }> {
  const timeout = AbortSignal.timeout(options.timeoutMs ?? 10_000);
  try {
    const response = await fetch(url, {
      method: options.method ?? (options.body !== undefined ? 'POST' : 'GET'),
      headers: {
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        Accept: 'application/json',
        ...(options.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      },
      ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
      signal: options.signal ? AbortSignal.any([options.signal, timeout]) : timeout,
      redirect: 'error',
    });
    const data = await response.json().catch(() => undefined);
    if (!response.ok) return { ok: false, status: response.status, data };
    return { ok: true, status: response.status, data };
  } catch {
    return { ok: false, status: 0, networkError: true };
  }
}

const GATEWAY_PREFIX = '/api/opentv';

/** Base URL for the sub-site OpenTV gateway. */
export function openTvGatewayBase(): string {
  return `${brandApiUrl()}${GATEWAY_PREFIX}`;
}

/** Base URL for external agents: `<site>/api/opentv/v1`. */
export function openTvAgentBase(): string {
  return `${brandApiUrl()}${GATEWAY_PREFIX}/v1`;
}

// ---------- Device login ----------

export function isLoginPending(): boolean {
  return pendingLogin !== null;
}

export function pendingLoginFields(): { loginPending: true; loginId: string; authUrl?: string } | null {
  if (!pendingLogin) return null;
  return {
    loginPending: true,
    loginId: pendingLogin.id,
    ...(pendingLogin.verificationUrl ? { authUrl: pendingLogin.verificationUrl } : {}),
  };
}

export function authorizationUrl(value?: string): string | undefined {
  if (!value) return undefined;
  try {
    const url = new URL(value);
    const site = new URL(brandApiUrl());
    if (url.origin !== site.origin) return undefined;
    if (url.username || url.password) return undefined;
    return url.href;
  } catch {
    return undefined;
  }
}

export async function cancelPendingLogin(loginId?: string): Promise<void> {
  if (loginId && pendingLogin?.id !== loginId) return;
  if (pendingLogin) pendingLogin.stopped = true;
  pendingLogin = null;
  pollAbort?.abort();
  pollAbort = undefined;
}

async function pollDeviceToken(login: OpenTvDeviceLogin & { id: string }): Promise<void> {
  const abort = new AbortController();
  pollAbort = abort;
  const deadline = login.expiresAt;
  while (pendingLogin && pendingLogin.id === login.id && !abort.signal.aborted && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, login.intervalMs));
    if (!pendingLogin || pendingLogin.id !== login.id || abort.signal.aborted) return;
    const res = await openTvFetchJson(`${openTvGatewayBase()}/device/token`, '', {
      method: 'POST',
      body: { deviceCode: login.deviceCode },
      timeoutMs: 8_000,
      signal: abort.signal,
    });
    if (res.ok && res.data?.access_token) {
      const session: OpenTvSession = {
        token: String(res.data.access_token),
        userId: String(res.data.user?.id ?? ''),
        username: String(res.data.user?.username ?? ''),
        role: res.data.user?.role ? String(res.data.user.role) : 'user',
        scopes: String(res.data.scope || '').split(',').map((s: string) => s.trim()).filter(Boolean),
        expiresAt: res.data.expires_in ? new Date(Date.now() + Number(res.data.expires_in) * 1000).toISOString() : undefined,
      };
      sessionCache = session;
      accountScope = undefined;
      await writeSessionFile(session).catch(() => {});
      pendingLogin = null;
      lastLoginError = undefined;
      emitEvent({ type: 'account:updated' });
      return;
    }
    const code = String(res.data?.error || '');
    if (code === 'access_denied' || code === 'expired_token' || code === 'invalid_grant') {
      pendingLogin = null;
      lastLoginError = code === 'access_denied' ? 'cancelled' : code === 'expired_token' ? 'timeout' : 'invalid_state';
      emitEvent({ type: 'account:updated' });
      return;
    }
    if (res.networkError) {
      // transient network failure: keep polling until the code expires
      continue;
    }
  }
  if (pendingLogin && pendingLogin.id === login.id) {
    pendingLogin = null;
    lastLoginError = 'timeout';
    emitEvent({ type: 'account:updated' });
  }
}

export async function startOpenTvLogin(): Promise<OpenTvDeviceLogin & { id: string }> {
  await cancelPendingLogin();
  lastLoginError = undefined;
  const brand = getBrand();
  const res = await openTvFetchJson(`${openTvGatewayBase()}/device/code`, '', {
    method: 'POST',
    body: { clientName: `${brand.productName} Desktop`, scopes: 'chat,image,video,audio,usage' },
    timeoutMs: 10_000,
  });
  if (!res.ok || !res.data?.device_code) {
    lastLoginError = res.networkError ? 'network_error' : 'runtime';
    throw new Error(res.networkError ? '无法连接站点，请检查网络后重试' : `获取设备授权码失败（HTTP ${res.status}）`);
  }
  const expiresIn = Number(res.data.expires_in) || 600;
  const login = {
    id: randomUUID(),
    deviceCode: String(res.data.device_code),
    userCode: String(res.data.user_code || ''),
    verificationUrl: String(res.data.verification_url || ''),
    intervalMs: Math.max(1500, (Number(res.data.interval) || 3) * 1000),
    expiresAt: Date.now() + expiresIn * 1000,
    stopped: false,
  };
  pendingLogin = login;
  void pollDeviceToken(login);
  return login;
}

export async function revokeOpenTvSession(): Promise<void> {
  const session = await resolveOpenTvSession();
  await cancelPendingLogin();
  if (session?.token) {
    await openTvFetchJson(`${openTvGatewayBase()}/token/revoke`, session.token, { method: 'POST', body: {}, timeoutMs: 6_000 }).catch(() => {});
  }
  sessionCache = null;
  accountScope = undefined;
  await writeSessionFile(null).catch(() => {});
}

// ---------- Account status ----------

export function personalWorkspace(): OpenDesignWorkspaceSummary {
  return {
    workspaceId: IICLAW_WORKSPACE_ID,
    workspaceName: IICLAW_WORKSPACE_NAME,
    workspaceType: 'personal',
    role: 'owner',
    permissions: { canManageBilling: true },
    isDefault: true,
  };
}

export interface OpenTvBalance {
  balance: number;
  bonusBalance: number;
  ossBalance: number;
  totalPoints: number;
}

export async function fetchOpenTvBalance(session: OpenTvSession): Promise<OpenTvBalance | null> {
  const res = await openTvFetchJson(`${openTvGatewayBase()}/balance`, session.token, { timeoutMs: 8_000 });
  if (!res.ok || !res.data) return null;
  const balance = Number(res.data.balance) || 0;
  const bonusBalance = Number(res.data.bonusBalance) || 0;
  const ossBalance = Number(res.data.ossBalance) || 0;
  return {
    balance,
    bonusBalance,
    ossBalance,
    totalPoints: Number(res.data.totalPoints) || balance + bonusBalance,
  };
}

export async function fetchOpenTvMe(session: OpenTvSession): Promise<Record<string, any> | null> {
  const res = await openTvFetchJson(`${openTvGatewayBase()}/me`, session.token, { timeoutMs: 8_000 });
  if (!res.ok || !res.data) return null;
  return res.data;
}

export interface OpenTvUsageQuery {
  page?: number;
  limit?: number;
  modelType?: string;
  dateFrom?: string;
  dateTo?: string;
}

export async function fetchOpenTvUsage(session: OpenTvSession, query: OpenTvUsageQuery = {}): Promise<Record<string, any> | null> {
  const params = new URLSearchParams();
  if (query.page) params.set('page', String(query.page));
  if (query.limit) params.set('limit', String(query.limit));
  if (query.modelType) params.set('modelType', query.modelType);
  if (query.dateFrom) params.set('dateFrom', query.dateFrom);
  if (query.dateTo) params.set('dateTo', query.dateTo);
  const suffix = params.toString() ? `?${params.toString()}` : '';
  const res = await openTvFetchJson(`${openTvGatewayBase()}/usage${suffix}`, session.token, { timeoutMs: 12_000 });
  if (!res.ok || !res.data) return null;
  return res.data;
}

export async function fetchOpenTvVisualStyles(session: OpenTvSession): Promise<Array<{
  value: string; label: string; stylePrompt: string; stylePromptCn?: string;
  avoidInstructions?: string; styleTag?: string; isPreset?: boolean; sortOrder?: number; previewImage?: string;
}>> {
  const res = await openTvFetchJson(`${openTvGatewayBase()}/visual-styles`, session.token, { timeoutMs: 8_000 });
  if (!res.ok || !Array.isArray(res.data?.styles)) return [];
  return res.data.styles
    .filter((row: any) => row && typeof row.value === 'string' && row.value.trim())
    .map((row: any) => ({
      value: String(row.value).trim(),
      label: String(row.label || row.value).trim(),
      stylePrompt: String(row.stylePrompt || row.style_prompt || ''),
      stylePromptCn: String(row.stylePromptCn || row.style_prompt_cn || '') || undefined,
      avoidInstructions: String(row.avoidInstructions || row.avoid_instructions || '') || undefined,
      styleTag: String(row.styleTag || row.style_tag || '') || undefined,
      isPreset: Boolean(row.isPreset ?? row.is_preset),
      sortOrder: Number(row.sortOrder ?? row.sort_order) || 0,
      previewImage: row.previewImage || row.preview_image || undefined,
    }));
}

/** Snapshot of the site's 148 visual_styles rows (user_id=16), bundled with the server so it still works when the gateway endpoint is unavailable. */
export function readVisualStylesFallback(): Array<{
  value: string; label: string; stylePrompt: string; stylePromptCn?: string;
  avoidInstructions?: string; styleTag?: string; isPreset?: boolean; sortOrder?: number; previewImage?: string;
}> {
  const raw = (visualStylesFallback as { styles?: unknown }).styles;
  if (!Array.isArray(raw)) return [];
  return (raw as Array<Record<string, unknown>>)
    .filter(row => row && typeof row.value === 'string' && String(row.value).trim())
    .map(row => ({
      value: String(row.value).trim(),
      label: String(row.label || row.value).trim(),
      stylePrompt: String(row.stylePrompt || ''),
      stylePromptCn: String(row.stylePromptCn || '') || undefined,
      avoidInstructions: String(row.avoidInstructions || '') || undefined,
      styleTag: String(row.styleTag || '') || undefined,
      isPreset: Boolean(row.isPreset),
      sortOrder: Number(row.sortOrder) || 0,
      previewImage: row.previewImage ? String(row.previewImage) : undefined,
    }));
}

const LOGIN_ERROR_MAP: Record<string, string> = {
  cancelled: 'cancelled',
  timeout: 'timeout',
  network_error: 'network_error',
  expired_token: 'timeout',
  invalid_grant: 'invalid_state',
  access_denied: 'cancelled',
};

/** Build the OpenTV `AccountStatus` from the stored sub-site session. */
export async function getOpenTvAccountStatus(force = false): Promise<AccountStatus> {
  const checkedAt = new Date().toISOString();
  const session = await resolveOpenTvSession(force);
  const workspace = personalWorkspace();

  if (!session) {
    return {
      mode: 'byok',
      signedIn: false,
      connectorInstalled: true,
      ...(pendingLogin ? pendingLoginFields() ?? {} : {}),
      ...(!pendingLogin && lastLoginError ? { loginError: lastLoginError as AccountStatus['loginError'] } : {}),
      checkedAt,
    };
  }

  const me = await fetchOpenTvMe(session);
  if (!me) {
    // 401 -> session expired; clear and ask for a new device login.
    const probe = await openTvFetchJson(`${openTvGatewayBase()}/me`, session.token, { timeoutMs: 6_000 });
    if (probe.status === 401 || probe.status === 403) {
      sessionCache = null;
      await writeSessionFile(null).catch(() => {});
      return {
        mode: 'byok',
        signedIn: false,
        connectorInstalled: true,
        reauthRequired: true,
        ...(pendingLogin ? pendingLoginFields() ?? {} : {}),
        checkedAt,
      };
    }
    // Network failure: keep the cached identity as signed in without billing.
    const scope = updateAccountScope(session.userId, session.token);
    return {
      mode: 'byok',
      signedIn: true,
      email: session.username,
      userId: session.userId,
      displayName: session.username,
      workspaceId: IICLAW_WORKSPACE_ID,
      workspaceName: IICLAW_WORKSPACE_NAME,
      workspaceType: 'personal',
      workspaceRole: 'owner',
      activeWorkspace: workspace,
      workspaces: [workspace],
      accountScope: scope,
      connectorInstalled: true,
      billingSyncWarning: 'Failed to sync cloud balance. 暂时无法同步账户点数。',
      checkedAt,
    };
  }

  const user = me.user || {};
  const scope = updateAccountScope(String(user.id || session.userId), session.token);
  const planTier = String(user.membershipTier || 'normal');
  const activePaid = Boolean(user.hasActivePaidMembership);
  const balance = Number(user.balance) || 0;
  const bonusBalance = Number(user.bonusBalance) || 0;
  const ossBalance = Number(user.ossBalance) || 0;
  const totalPoints = balance + bonusBalance;

  return {
    mode: 'byok',
    signedIn: true,
    email: String(user.username || session.username || ''),
    userId: String(user.id || session.userId || ''),
    displayName: String(user.nickname || user.username || session.username || ''),
    plan: activePaid ? planTier : 'normal',
    workspaceId: IICLAW_WORKSPACE_ID,
    workspaceName: IICLAW_WORKSPACE_NAME,
    workspaceType: 'personal',
    workspaceRole: 'owner',
    activeWorkspace: workspace,
    workspaces: [workspace],
    accountScope: scope,
    connectorInstalled: true,
    billing: {
      balanceUsd: 0,
      points: totalPoints,
      balancePoints: balance,
      bonusPoints: bonusBalance,
      ossPoints: ossBalance,
      currency: 'points',
      unitLabel: '点',
      planTier: activePaid ? planTier : 'free',
      planStatus: activePaid ? 'active' : 'inactive',
      planPeriodEnd: user.membershipExpiresAt || undefined,
      expiresAt: user.membershipExpiresAt || undefined,
      source: 'workspace_snapshot',
      updatedAt: new Date().toISOString(),
    },
    checkedAt,
  };
}

/** Push a refreshed `/api/public/site-config` payload into the runtime brand. */
export async function refreshRuntimeBrand(): Promise<BrandRuntimeConfig | null> {
  // 桌面客户端走「网站信息」中动态配置的独立站点名称与 Favicon（?desktop=opentv）。
  // 若后端尚未返回 desktopClients，则保留本客户端已打包的品牌名称/图标，不回退到主站共享名称。
  const res = await openTvFetchJson(`${brandApiUrl()}/api/public/site-config?desktop=opentv`, '', { timeoutMs: 6_000 });
  if (!res.ok || !res.data) return null;
  const data = res.data as Record<string, unknown>;
  const desktopClients = (data.desktopClients && typeof data.desktopClients === 'object')
    ? data.desktopClients as Record<string, { name?: unknown; favicon?: unknown }>
    : null;
  const dedicated = desktopClients?.opentv;
  const dedicatedName = typeof dedicated?.name === 'string' ? dedicated.name.trim() : '';
  const dedicatedFavicon = typeof dedicated?.favicon === 'string' ? dedicated.favicon.trim() : '';
  // 后端尚未升级（没有 desktopClients 字段）时保留已打包的客户端名称与图标，不回退到主站共享名称。
  const sharedFallback = data.desktopClient === 'opentv';
  return setRuntimeBrand({
    ...(dedicatedName ? { productName: dedicatedName, siteName: dedicatedName }
      : sharedFallback && typeof data.siteName === 'string' && data.siteName.trim()
        ? { productName: data.siteName.trim(), siteName: data.siteName.trim() } : {}),
    ...(typeof data.siteUrl === 'string' && data.siteUrl.trim() ? { siteUrl: data.siteUrl.trim() } : {}),
    ...(typeof data.siteLogo === 'string' ? { siteLogo: data.siteLogo } : {}),
    ...(dedicatedFavicon ? { siteFavicon: dedicatedFavicon }
      : sharedFallback && typeof data.siteFavicon === 'string' ? { siteFavicon: data.siteFavicon } : {}),
    ...(typeof data.siteDescription === 'string' ? { siteDescription: data.siteDescription } : {}),
    ...(typeof data.siteSlogan === 'string' ? { siteSlogan: data.siteSlogan } : {}),
    ...(typeof data.siteIcp === 'string' ? { siteIcp: data.siteIcp } : {}),
    ...(typeof data.desktopDownloadUrl === 'string' ? { desktopDownloadUrl: data.desktopDownloadUrl } : {}),
    ...(typeof data.updateFeedUrl === 'string' && data.updateFeedUrl.trim() ? { updateFeedUrl: data.updateFeedUrl.trim() } : {}),
    ...(typeof data.officialWebsiteQrCode === 'string' ? { groupQrCode: data.officialWebsiteQrCode } : {}),
    ...(typeof data.supportWechatId === 'string' ? { supportWechatId: data.supportWechatId } : {}),
    ...(typeof data.supportWechatQrCode === 'string' ? { supportWechatQrCode: data.supportWechatQrCode } : {}),
    ...(typeof data.userManualUrl === 'string' ? { userManualUrl: data.userManualUrl } : {}),
  });
}

// ---------- Legacy data migration (first launch only) ----------

export interface MigrationResult {
  performed: boolean;
  copied: string[];
  skipped?: string;
}

const MIGRATION_MARKER = 'legacy-migration-v1.json';

/** Copy user-visible preferences from the old OpenTV profile on first launch. */
export async function migrateLegacyOpenTvData(): Promise<MigrationResult> {
  const dir = iclawAccountDir();
  const marker = path.join(dir, MIGRATION_MARKER);
  try {
    await readFile(marker, 'utf8');
    return { performed: false, copied: [] };
  } catch { /* not migrated yet */ }

  const home = (process.platform === 'win32' ? process.env.USERPROFILE : process.env.HOME)?.trim() || os.homedir();
  const legacyConfigDir = path.join(home, '.opentv');
  const legacyAppData = process.platform === 'darwin'
    ? path.join(home, 'Library', 'Application Support', 'OpenTV')
    : process.platform === 'win32'
      ? path.join(process.env.APPDATA || path.join(home, 'AppData', 'Roaming'), 'OpenTV')
      : path.join(process.env.XDG_CONFIG_HOME || path.join(home, '.config'), 'OpenTV');

  const copied: string[] = [];
  const copyIfExists = async (from: string, to: string, label: string) => {
    try {
      const bytes = await readFile(from);
      await mkdir(path.dirname(to), { recursive: true });
      await writeFile(to, bytes);
      copied.push(label);
    } catch { /* absent or unreadable: skip */ }
  };

  await mkdir(dir, { recursive: true });
  await copyIfExists(path.join(legacyConfigDir, 'config.json'), path.join(dir, 'legacy-opentv-config.json'), 'config');
  await copyIfExists(path.join(legacyAppData, 'window-state.json'), path.join(dir, 'window-state.json'), 'window-state');
  await copyIfExists(path.join(legacyConfigDir, 'projects.json'), path.join(dir, 'legacy-projects.json'), 'projects');

  await writeFile(marker, JSON.stringify({
    migratedAt: new Date().toISOString(),
    source: legacyConfigDir,
    copied,
  }, null, 2));
  return { performed: true, copied };
}

export function getCachedOpenTvUserId(): string | null {
  return sessionCache?.userId || null;
}

export function getOpenTvSessionToken(): string | null {
  return sessionCache?.token || null;
}

export { hashToken };
