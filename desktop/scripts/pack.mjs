import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

// electron-builder does not expand env placeholders in executableName / plist
// fields, so pass the brand-derived values as CLI config overrides.
const desktopDir = fileURLToPath(new URL('..', import.meta.url));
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
