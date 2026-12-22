/**
 * Brand constants.
 *
 * A sub-site build always has `brand.generated.json` (written by
 * `scripts/branding-sync.mjs`). There is intentionally no OpenTV fallback
 * brand: importing this module in a build without generated brand data fails.
 *
 * `brand.json` only keeps repository metadata and the legacy identifiers that
 * installed users depend on (archive extensions, storage prefixes, deep link
 * compatibility).
 */
import brandConfig from './brand.json' with { type: 'json' };
import generated from './brand.generated.json' with { type: 'json' };

type GeneratedBrand = {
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
  winExecutableName?: string;
  shortcutName?: string;
  artifactPrefix?: string;
  local: { logo?: string | null; favicon?: string | null; icon?: string | null; iconPng?: string | null };
  generatedAt: string;
  source: string;
};

const brand = generated as GeneratedBrand;
if (!brand?.productName || !brand?.siteUrl || !brand?.appId || !brand?.slug) {
  throw new Error('Missing sub-site brand configuration (shared/brand.generated.json). Run scripts/branding-sync.mjs first.');
}

const siteHost = (() => {
  try { return new URL(brand.siteUrl).hostname; } catch { return ''; }
})();

const slugUpper = brand.slug.replace(/[^a-z0-9]+/gi, '-').toUpperCase();
const artifactPrefix = typeof brand.artifactPrefix === 'string' && /^[A-Za-z0-9-]+$/.test(brand.artifactPrefix)
  ? brand.artifactPrefix
  : brand.slug.replace(/(^|-)([a-z])/g, (_m, _d, c: string) => c.toUpperCase()).replace(/-/g, '');

export const BRAND = {
  brandId: brand.brandId,
  displayName: brand.productName,
  candidateDisplayName: `${brand.productName} Test`,
  shortName: brand.siteName,
  slug: brand.slug,
  artifactPrefix,
  websiteUrl: brand.siteUrl,
  copyright: `Copyright © 2026 ${brand.siteName || brand.productName}`,
  maintainer: brand.siteName || brand.productName,
  siteLogo: brand.siteLogo,
  siteFavicon: brand.siteFavicon,
  siteDescription: brand.siteDescription,
  siteSlogan: brand.siteSlogan,
  siteIcp: brand.siteIcp,
  desktopDownloadUrl: brand.desktopDownloadUrl,
  updateFeedUrl: brand.updateFeedUrl || '',
  groupQrCode: brand.groupQrCode,
  supportWechatId: brand.supportWechatId,
  supportWechatQrCode: brand.supportWechatQrCode,
  userManualUrl: brand.userManualUrl,
  repositoryId: brandConfig.repository.id,
  repositorySlug: brandConfig.repository.defaultSlug,
  internal: {
    appId: brand.appId,
    candidateAppId: `${brand.appId}.candidate`,
    macBundleBaseName: brand.productName,
    macExecutableName: brand.productName,
    winExecutableName: brand.winExecutableName || brand.slug,
    shortcutName: brand.shortcutName || brand.productName,
    winCandidateInstallDirName: `${brand.productName}-Test`,
    linuxExecutableName: brand.slug,
    profileName: brand.profileName,
    candidateProfileName: `${brand.profileName} Test`,
    homeDirName: `.${brand.slug}`,
    defaultProjectsDirName: `${brand.productName}Projects`,
    cliCommand: brand.slug,
    mcpServerName: 'opentv',
    installerOwner: `@${brand.slug}/installer`,
    tracertProduct: 'opentv',
    signedConfigProduct: 'opentv',
    sentryReleasePrefix: `${brand.slug}-desktop`,
    updateFeedOrigin: (() => {
      const raw = brand.updateFeedUrl || brand.siteUrl;
      try { return new URL(raw).origin; } catch { return ''; }
    })(),
    updateFeedPrefix: `${brand.slug}/desktop`,
    updateFeedCompatArtifactPrefix: artifactPrefix,
    deepLinkSchemes: [brand.deepLinkScheme],
    candidateDeepLinkSchemes: [`${brand.deepLinkScheme}-candidate`],
    updateProtocol: `${brand.slug}-update`,
    candidateUpdateProtocol: `${brand.slug}-update-candidate`,
    primaryArchiveExt: `.${brand.slug}.zip`,
    winFileAssocProgIdPrefix: `${slugUpper}TV`,
  },
  legacy: brandConfig.legacy,
  generatedAt: brand.generatedAt,
  source: brand.source,
} as const;

export const CURRENT_MAC_HELPER = BRAND.internal.macBundleBaseName + ' Helper';
export const LEGACY_MAC_HELPERS = BRAND.legacy.macHelperNames.filter(name => name !== CURRENT_MAC_HELPER);
export const LEGACY_STORAGE_PREFIXES = BRAND.legacy.storagePrefixes;

export const MAC_APP_NAME = BRAND.internal.macBundleBaseName + '.app';
export const BRAND_HOST = siteHost || brand.slug;
export const DISPLAY_NAMES = [...new Set([BRAND.displayName, ...BRAND.legacy.displayNames])];
// Sub-site builds never advertise upstream product names in SEO keywords.
export const BRAND_KEYWORDS = [BRAND.displayName, BRAND_HOST, brand.siteSlogan].filter(Boolean).join(', ');

type Environment = Record<string, string | undefined>;

export function isGitHubRepositorySlug(value: unknown): value is string {
  return typeof value === 'string' && /^[\w.-]+\/[\w.-]+$/.test(value) &&
    !value.split('/').some(part => part === '.' || part === '..');
}

export function resolveGitHubRepository(env: Environment = {}) {
  const slug = env.GITHUB_REPOSITORY;
  return isGitHubRepositorySlug(slug) ? slug : BRAND.repositorySlug;
}

export function brandViteDefine(env: Environment = {}) {
  return { __OPENTV_REPO_SLUG__: JSON.stringify(resolveGitHubRepository(env)) };
}
