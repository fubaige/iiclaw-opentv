const { readFileSync } = require('node:fs');
const { join } = require('node:path');

/**
 * Build identity comes from the generated sub-site brand
 * (`shared/brand.generated.json`, written by scripts/branding-sync.mjs).
 * There is no OpenTV fallback brand.
 */
const sharedDir = join(__dirname, '..', '..', 'shared');
const brandConfig = JSON.parse(readFileSync(join(sharedDir, 'brand.json'), 'utf8'));
let generated;
try {
  generated = JSON.parse(readFileSync(join(sharedDir, 'brand.generated.json'), 'utf8'));
} catch {
  // Legacy upstream test fixtures only write shared/brand.json with brand/internal blocks.
  const legacyBrand = brandConfig.brand || {};
  const legacyInternal = brandConfig.internal || {};
  generated = {
    brandId: legacyBrand.shortName || 'opentv',
    productName: legacyBrand.displayName || legacyInternal.macBundleBaseName || 'OpenTV',
    siteName: legacyBrand.shortName || legacyBrand.displayName || 'OpenTV',
    siteUrl: legacyBrand.websiteUrl || 'https://example.invalid',
    slug: legacyBrand.artifactPrefix || 'opentv',
    artifactPrefix: legacyBrand.artifactPrefix || 'OpenTV',
    appId: legacyInternal.appId || 'io.opentv.desktop',
    deepLinkScheme: (legacyInternal.deepLinkSchemes || ['opentv'])[0],
    profileName: legacyInternal.profileName || 'opentv',
  };
}
const legacy = brandConfig.legacy || {};

const camel = (slug) => slug.replace(/(^|-)([a-z])/g, (_m, _d, c) => c.toUpperCase()).replace(/-/g, '');
const artifactPrefix = generated.artifactPrefix || camel(generated.slug);
const brand = {
  displayName: generated.productName,
  candidateDisplayName: `${generated.productName} Test`,
  shortName: generated.siteName,
  slug: generated.slug,
  artifactPrefix,
  websiteUrl: generated.siteUrl,
  copyright: `Copyright © 2026 ${generated.siteName || generated.productName}`,
  maintainer: generated.siteName || generated.productName,
};
const internal = {
  appId: generated.appId,
  candidateAppId: `${generated.appId}.candidate`,
  macBundleBaseName: generated.productName,
  // The Windows executable/install directory is slug-based (`iiclaw-opentv.exe`)
  // so it never collides with another installed app that shares the same
  // display product name (e.g. the site's separate desktop client). The
  // shortcut keeps the friendly product name.
  winExecutableName: generated.winExecutableName || generated.slug,
  winCandidateInstallDirName: `${generated.productName}-Test`,
  linuxExecutableName: generated.slug,
  profileName: generated.profileName,
  candidateProfileName: `${generated.profileName} Test`,
  deepLinkSchemes: [generated.deepLinkScheme],
  candidateDeepLinkSchemes: [`${generated.deepLinkScheme}-candidate`],
  winFileAssocProgIdPrefix: `${generated.slug.replace(/[^a-z0-9]+/gi, '-').toUpperCase()}TV`,
  primaryArchiveExt: `.${generated.slug}.zip`,
  // Legacy formats stay readable: old OpenTV/OpenDesign archives and links are still imported/opened.
  legacyArchiveExtensions: legacy.archiveExtensions || ['odtv', 'opentv.zip', 'opendesign-tv.zip'],
  archiveExtensions: [`.${generated.slug}.zip`, ...(legacy.archiveExtensions || ['odtv', 'opentv.zip', 'opendesign-tv.zip'])],
  legacyDeepLinkSchemes: ['opendesign-tv', 'opendesign-tv-candidate'],
  shortcutName: generated.shortcutName || generated.productName,
};

// Match build.mjs. Switching a test binary to prod never changes its OS identity.
module.exports = ({ platform = process.platform, env = process.env } = {}) => {
  const candidate = env.OPENTV_API_ENV === 'test' || env.OPENTV_UPDATE_CHANNEL === 'test';
  const name = candidate ? brand.candidateDisplayName : brand.displayName;
  const shortcut = candidate ? `${name}` : internal.shortcutName;
  const artifact = brand.artifactPrefix + '-${version}-${os}-${arch}';
  const schemes = candidate ? internal.candidateDeepLinkSchemes : internal.deepLinkSchemes;
  const legacySchemes = candidate ? [] : internal.legacyDeepLinkSchemes;
  const down = (value) => String(value || '').replace(/\/+$/, '');
  const feedBase = generated.updateFeedUrl
    ? down(generated.updateFeedUrl)
    : generated.siteUrl ? `${down(generated.siteUrl)}/updates/desktop` : '';
  const publish = {
    provider: 'generic',
    url: feedBase ? `${feedBase}/stable/` : 'https://updates.invalid/opentv/desktop/stable/',
  };
  return {
    appId: candidate ? internal.candidateAppId : internal.appId,
    publish,
    // Builds require native media tools. On Windows Electron's toast activator
    // reads the PE ProductName (not app.name) to create or replace <name>.lnk.
    productName: platform === 'win32' ? name : internal.macBundleBaseName,
    // The publisher/company shown by Windows (Installed apps, executable version
    // info) and the packaged package.json author are always the site name, never a
    // hard-coded company. NSIS uses appInfo.description for shortcut comments.
    extraMetadata: {
      author: { name: brand.displayName },
      ...(platform === 'win32' && { description: name }),
    },
    // A dedicated executable name (slug) keeps this client side-by-side with
    // other installed apps that share the same display product name.
    win: {
      executableName: internal.winExecutableName,
      signtoolOptions: { publisherName: [brand.displayName] },
    },
    copyright: brand.copyright,
    artifactName: artifact + '.${ext}',
    mac: {
      extendInfo: {
        CFBundleExecutable: brand.displayName,
        CFBundleDisplayName: brand.displayName,
        NSMicrophoneUsageDescription: brand.displayName + ' uses the microphone to hear your voice commands.',
        NSScreenCaptureUsageDescription: brand.displayName + ' captures your screen to provide real-time visual controls and on-screen guidance.',
      },
    },
    linux: { maintainer: brand.maintainer, executableName: internal.linuxExecutableName },
    portable: { artifactName: artifact + '-portable.${ext}' },
    nsis: { artifactName: artifact + '-setup.${ext}', shortcutName: shortcut, uninstallDisplayName: name },
    protocols: [{ name, schemes: [...new Set([...schemes, ...legacySchemes])] }],
    // A test install must never take over or uninstall the release associations.
    fileAssociations: candidate ? [] : [
      ...internal.archiveExtensions.map((ext) => ({ ext, mimeType: ext === 'odtv' ? 'application/x-opendesign-tv' : 'application/x-' + ext.replace(/\./g, '-') })),
    ].map(({ ext, mimeType }) => ({
      ext, mimeType, name: internal.winFileAssocProgIdPrefix + '.' + ext, description: brand.displayName + ' Project', role: 'Editor',
    })),
  };
};
