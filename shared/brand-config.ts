/**
 * Brand configuration for sub-site builds.
 *
 * A packaged OpenTV client belongs to exactly one sub-site: its name, URL,
 * logo and favicon come from that site's `system_config` (served by
 * `/api/public/site-config`). There is no OpenTV fallback brand.
 *
 * Build flow:
 *   1. `scripts/branding-sync.mjs` fetches the site config and writes
 *      `shared/brand.generated.json`.
 *   2. Vite, esbuild and electron-builder read that file.
 *   3. At runtime the sidecar refreshes the same endpoint and exposes it via
 *      `GET /api/branding` plus an injected `data-brand-config` attribute.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { validSiteOrigin } from './brand-validate.ts';

export interface LocalBrandAssets {
  logo?: string | null;
  favicon?: string | null;
  icon?: string | null;
  iconPng?: string | null;
  web?: { dir: string; logo: string; favicon: string; ico: string } | null;
}

export interface BrandConfig {
  brandId: string;
  productName: string;
  siteName: string;
  siteUrl: string;
  siteLogo: string;
  siteFavicon: string;
  siteDescription: string;
  siteSlogan: string;
  siteIcp: string;
  desktopDownloadUrl: string;
  updateFeedUrl?: string;
  groupQrCode: string;
  supportWechatId: string;
  supportWechatQrCode: string;
  userManualUrl: string;
  appId: string;
  deepLinkScheme: string;
  slug: string;
  profileName: string;
  dataDirName: string;
  local: LocalBrandAssets;
  generatedAt: string;
  source: string;
  artifactPrefix?: string;
  winExecutableName?: string;
  shortcutName?: string;
  /** 主站桌面客户端标识（例如 opentv / iiclaw），用于刷新品牌时继续读取该客户端的独立站点配置。 */
  desktopClient?: string;
}

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const BRAND_GENERATED_PATH = path.join(__dirname, 'brand.generated.json');

const str = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');

export function validSlug(raw: unknown): string {
  const value = str(raw).toLowerCase();
  if (!/^[a-z0-9][a-z0-9-]{1,48}$/.test(value)) throw new Error(`Invalid brand slug: ${value || '(empty)'}`);
  return value;
}

export function validAppId(raw: unknown): string {
  const value = str(raw);
  if (!/^[a-z][a-z0-9]*(\.[a-z0-9-]+)+$/i.test(value)) throw new Error(`Invalid brand appId: ${value || '(empty)'}`);
  return value;
}

export function validScheme(raw: unknown): string {
  const value = str(raw);
  if (!/^[a-z][a-z0-9-]{1,31}$/i.test(value)) throw new Error(`Invalid brand deepLinkScheme: ${value || '(empty)'}`);
  return value;
}

/** Build a BrandConfig from the sub-site `/api/public/site-config` payload. */
export function brandFromSiteConfig(siteConfig: Record<string, unknown>, options: {
  siteUrl: string;
  appId: string;
  scheme: string;
  slug: string;
  profileName?: string;
  artifactPrefix?: string;
  winExecutableName?: string;
  shortcutName?: string;
  desktopClient?: string;
  local?: LocalBrandAssets;
}): BrandConfig {
  const siteUrl = validSiteOrigin(siteConfig.siteUrl || options.siteUrl);
  const siteName = str(siteConfig.siteName);
  const siteLogo = str(siteConfig.siteLogo);
  if (!siteName) throw new Error('Sub-site brand requires system_config.site_name');
  if (!siteLogo) throw new Error('Sub-site brand requires system_config.site_logo');
  const slug = validSlug(options.slug);
  const appId = validAppId(options.appId);
  const deepLinkScheme = validScheme(options.scheme);
  const winExecutableName = str(options.winExecutableName);
  const shortcutName = str(options.shortcutName) || siteName;
  if (winExecutableName && !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(winExecutableName)) {
    throw new Error(`Invalid brand winExecutableName: ${winExecutableName}`);
  }
  if (/["$\r\n]/.test(shortcutName)) {
    throw new Error(`Invalid brand shortcutName: ${shortcutName}`);
  }
  if (/["$\r\n]/.test(siteName)) {
    throw new Error(`Unsafe brand productName: ${siteName}`);
  }
  return {
    brandId: slug,
    productName: siteName,
    siteName,
    siteUrl,
    siteLogo,
    siteFavicon: str(siteConfig.siteFavicon) || siteLogo,
    siteDescription: str(siteConfig.siteDescription),
    siteSlogan: str(siteConfig.siteSlogan),
    siteIcp: str(siteConfig.siteIcp),
    desktopDownloadUrl: str(siteConfig.desktopDownloadUrl),
    ...(str(siteConfig.updateFeedUrl) ? { updateFeedUrl: str(siteConfig.updateFeedUrl) } : {}),
    groupQrCode: str(siteConfig.officialWebsiteQrCode) || str(siteConfig.groupQrCode),
    supportWechatId: str(siteConfig.supportWechatId),
    supportWechatQrCode: str(siteConfig.supportWechatQrCode),
    userManualUrl: str(siteConfig.userManualUrl),
    appId,
    deepLinkScheme,
    slug,
    ...(str(options.artifactPrefix) ? { artifactPrefix: str(options.artifactPrefix) } : {}),
    ...(winExecutableName ? { winExecutableName } : {}),
    shortcutName,
    ...(str(options.desktopClient) ? { desktopClient: str(options.desktopClient) } : {}),
    profileName: str(options.profileName) || slug,
    dataDirName: slug,
    local: options.local ?? {},
    generatedAt: new Date().toISOString(),
    source: `${siteUrl}/api/public/site-config`,
  };
}

/** Load the generated brand. Throws when the build was not branded for a sub-site. */
export function loadGeneratedBrand(file = BRAND_GENERATED_PATH): BrandConfig {
  if (!fs.existsSync(file)) {
    throw new Error(`Missing ${file}. Run "node scripts/branding-sync.mjs --site-url <sub-site> --app-id <id> --scheme <scheme> --slug <slug>" before building.`);
  }
  const parsed = JSON.parse(fs.readFileSync(file, 'utf8')) as BrandConfig;
  if (!parsed?.productName || !parsed?.siteUrl || !parsed?.appId) {
    throw new Error(`Invalid brand file ${file}`);
  }
  return parsed;
}

export function loadGeneratedBrandOrNull(file = BRAND_GENERATED_PATH): BrandConfig | null {
  try { return loadGeneratedBrand(file); } catch { return null; }
}

export { validSiteOrigin };
