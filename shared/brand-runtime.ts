/**
 * Shared brand endpoint helpers.
 *
 * A sub-site build is pinned to one site (`brand.generated.json`). Runtime
 * requests to that site derive login, recharge and API URLs from the brand's
 * `siteUrl` instead of hard-coding any domain.
 */
import brandConfig from './brand.generated.json' with { type: 'json' };
import { validSiteOrigin } from './brand-validate.ts';
export { validSiteOrigin };

export interface BrandRuntimeConfig {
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
  local: { logo?: string | null; favicon?: string | null; icon?: string | null; iconPng?: string | null };
  generatedAt: string;
  source: string;
}

const pinned = brandConfig as BrandRuntimeConfig;
export const PINNED_SITE_URL: string = (() => {
  try { return validSiteOrigin(pinned.siteUrl); } catch { return pinned.siteUrl || ''; }
})();

let runtime: BrandRuntimeConfig | null = null;

export function getBrand(): BrandRuntimeConfig {
  return runtime ?? pinned;
}

/** Replace the runtime brand after a successful refresh. Returns the new value. */
export function setRuntimeBrand(next: Partial<BrandRuntimeConfig>): BrandRuntimeConfig {
  const base = runtime ?? pinned;
  let siteUrl = base.siteUrl;
  if (typeof next.siteUrl === 'string' && next.siteUrl.trim()) {
    try { siteUrl = validSiteOrigin(next.siteUrl); } catch { /* keep previous valid origin */ }
  }
  runtime = {
    ...base,
    ...next,
    siteUrl,
    productName: String(next.productName || next.siteName || base.productName || '').trim() || base.productName,
    siteName: String(next.siteName || next.productName || base.siteName || '').trim() || base.siteName,
    siteLogo: next.siteLogo !== undefined ? String(next.siteLogo || '') : base.siteLogo,
    siteFavicon: next.siteFavicon !== undefined ? String(next.siteFavicon || '') : base.siteFavicon,
    ...(next.updateFeedUrl !== undefined ? { updateFeedUrl: String(next.updateFeedUrl || '') } : {}),
  };
  return runtime;
}

export function resetRuntimeBrand(): void {
  runtime = null;
}

/** API origin for the current sub-site. */
export function brandApiUrl(): string {
  return getBrand().siteUrl.replace(/\/+$/, '');
}

/** Login / device authorization origin. */
export function brandLoginUrl(): string {
  return `${brandApiUrl()}/opentv/authorize`;
}

/** Recharge page (defaults to the recharge tab). */
export function brandRechargeUrl(): string {
  return `${brandApiUrl()}/recharge?tab=recharge`;
}

/** Subscription / membership plans page. */
export function brandPlansUrl(): string {
  return `${brandApiUrl()}/recharge?tab=recharge`;
}

/** Desktop download page. */
export function brandDownloadUrl(): string {
  return getBrand().desktopDownloadUrl || `${brandApiUrl()}/desktop-app`;
}

export function brandWebOrigin(): string {
  try { return new URL(brandApiUrl()).origin; } catch { return ''; }
}

export function brandHostname(): string {
  try { return new URL(brandApiUrl()).hostname; } catch { return getBrand().slug; }
}

/** True when `url` belongs to the configured sub-site origin. */
export function isBrandSiteUrl(url: URL): boolean {
  const origin = brandWebOrigin();
  return Boolean(origin) && url.origin === origin;
}

/** Public, serializable brand payload for /api/branding and HTML injection. */
export function brandConfigPayload() {
  const b = getBrand();
  return {
    brandId: b.brandId,
    productName: b.productName,
    siteName: b.siteName,
    siteUrl: brandApiUrl(),
    siteLogo: b.siteLogo,
    siteFavicon: b.siteFavicon,
    siteDescription: b.siteDescription,
    siteSlogan: b.siteSlogan,
    siteIcp: b.siteIcp,
    desktopDownloadUrl: b.desktopDownloadUrl,
    ...(b.updateFeedUrl ? { updateFeedUrl: b.updateFeedUrl } : {}),
    groupQrCode: b.groupQrCode,
    supportWechatId: b.supportWechatId,
    supportWechatQrCode: b.supportWechatQrCode,
    userManualUrl: b.userManualUrl,
    appId: b.appId,
    deepLinkScheme: b.deepLinkScheme,
    slug: b.slug,
    local: b.local,
  };
}

/** Inject the runtime brand snapshot before any module executes. */
export function injectBrandConfigIntoHtml(html: string, payload = brandConfigPayload()): string {
  const encoded = encodeURIComponent(JSON.stringify(payload));
  return html.replace('<html ', `<html data-brand-config="${encoded}" `);
}
