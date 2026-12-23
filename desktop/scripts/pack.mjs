import { spawn, execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

// electron-builder does not expand env placeholders in executableName / plist
// fields, so pass the brand-derived values as CLI config overrides.
const desktopDir = fileURLToPath(new URL('..', import.meta.url));

// 打包前再同步一次主站「网站信息」的独立名称/Favicon，确保安装包名称与图标是最新配置。
function resolveBrandSyncArgs(dir) {
  let existing = {};
  try {
    existing = JSON.parse(readFileSync(path.join(dir, '..', 'shared', 'brand.generated.json'), 'utf8'));
  } catch { /* 首次构建 */ }
  const pick = (value, fallback) => (String(value || '').trim() || fallback);
  const siteUrl = pick(process.env.OPENTV_BRAND_SITE_URL || existing.siteUrl, 'https://www.iiclaw.cn');
  const slug = pick(process.env.OPENTV_BRAND_SLUG || existing.slug, 'iiclaw-opentv');
  const appId = pick(process.env.OPENTV_BRAND_APP_ID || existing.appId, `cn.${slug}.opentv`);
  const scheme = pick(process.env.OPENTV_BRAND_SCHEME || existing.deepLinkScheme, `${slug}-opentv`);
  const host = (() => { try { return new URL(siteUrl).hostname.toLowerCase(); } catch { return ''; } })();
  const desktop = process.env.OPENTV_BRAND_DESKTOP || existing.desktopClient
    || (host === 'iiclaw.cn' || host.endsWith('.iiclaw.cn') ? 'opentv' : '');
  const args = ['--slug', slug, '--app-id', appId, '--scheme', scheme];
  if (desktop) args.push('--desktop', desktop);
  args.push('--site-url', siteUrl);
  return args;
}
if (process.env.OPENTV_SKIP_BRAND_SYNC !== '1') {
  console.log('[pack] syncing brand config from site 网站信息 ...');
  execFileSync(process.execPath, [
    '--experimental-strip-types', path.join(desktopDir, '..', 'scripts', 'branding-sync.mjs'),
    ...resolveBrandSyncArgs(desktopDir),
  ], { stdio: 'inherit', cwd: path.join(desktopDir, '..') });
}
const brand = JSON.parse(readFileSync(path.join(desktopDir, '..', 'shared', 'brand.generated.json'), 'utf8'));
const feed = process.env.OPENTV_UPDATE_FEED_URL
  || (brand.updateFeedUrl || (brand.siteUrl ? brand.siteUrl.replace(/\/+$/, '') + '/updates/desktop/stable/' : ''));
const overrides = [
  `-c.win.executableName=${brand.winExecutableName || brand.slug}`,
  `-c.linux.executableName=${brand.slug}`,
  `-c.mac.extendInfo.CFBundleExecutable=${brand.productName}`,
  `-c.publish.url=${feed}`,
  `-c.appId=${brand.appId}`,
  `-c.productName=${brand.productName}`,
  `-c.nsis.shortcutName=${brand.shortcutName || brand.productName}`,
];
const args = [...overrides, ...process.argv.slice(2)];
const cli = fileURLToPath(new URL('../node_modules/electron-builder/cli.js', import.meta.url));
const child = spawn(process.execPath, [cli, ...args], { stdio: 'inherit', env: { ...process.env } });
child.on('exit', (code, signal) => {
  if (signal) process.kill(process.pid, signal);
  else process.exit(code ?? 1);
});
