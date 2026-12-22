import { readFileSync, writeFileSync } from 'node:fs';
import { parse, stringify } from 'yaml';

export function updateChannel(env) {
  const channel = env.OPENTV_UPDATE_CHANNEL || 'none';
  if (!['none', 'test', 'stable'].includes(channel)) throw new Error('Invalid OPENTV_UPDATE_CHANNEL');
  if (env.OPENTV_API_ENV === 'test' && channel === 'stable') throw new Error('Test API cannot use stable updates');
  return channel;
}

export function signedConfigChannel(env) {
  return updateChannel(env) === 'test' || env.OPENTV_API_ENV === 'test' ? 'test' : 'stable';
}

// Run on the disposable candidate checkout before packaging. Electron-builder
// derives the shared pending-update cache directory from the package name.
export function configureTestChannel(directory, env = process.env) {
  const file = new URL('electron-builder.yml', directory);
  const config = parse(readFileSync(file, 'utf8'));
  config.publish ||= { provider: 'generic' };
  config.publish.url = env.OPENTV_UPDATE_FEED_URL || testFeedUrl(config.publish.url);
  writeFileSync(file, stringify(config));
  const pkg = new URL('package.json', directory);
  writeFileSync(pkg, JSON.stringify({ ...JSON.parse(readFileSync(pkg, 'utf8')), name: '@opentv/desktop-test' }));
}

function testFeedUrl(configured) {
  if (typeof configured === 'string' && configured.includes('/stable/')) return configured.replace('/stable/', '/test/');
  try {
    const brand = JSON.parse(readFileSync(new URL('../../shared/brand.generated.json', import.meta.url), 'utf8'));
    const base = brand.updateFeedUrl || (brand.siteUrl ? String(brand.siteUrl).replace(/\/+$/, '') + '/updates/desktop' : '');
    if (base) return base.replace(/\/+$/, '') + '/test/';
  } catch { /* tests may run without a generated brand */ }
  return 'https://updates.invalid/opentv/desktop/test/';
}

/** Substitute ${env.*} placeholders in electron-builder.yml from the generated brand. */
export function applyBrandPackagingEnv(env = process.env) {
  const next = { ...env };
  let brand = {};
  try {
    brand = JSON.parse(readFileSync(new URL('../../shared/brand.generated.json', import.meta.url), 'utf8'));
  } catch { /* tests may run without a generated brand */ }
  next.OPENTV_MAC_EXECUTABLE ??= brand.productName;
  next.OPENTV_WIN_EXECUTABLE ??= brand.productName;
  next.OPENTV_LINUX_EXECUTABLE ??= brand.slug;
  const feed = next.OPENTV_UPDATE_FEED_URL || brand.updateFeedUrl || (brand.siteUrl ? String(brand.siteUrl).replace(/\/+$/, '') + '/updates/desktop/stable/' : '');
  if (feed) next.OPENTV_UPDATE_FEED_URL = feed;
  return next;
}

if (import.meta.main && updateChannel(process.env) === 'test') {
  configureTestChannel(new URL('../', import.meta.url));
}
