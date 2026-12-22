#!/usr/bin/env node
/**
 * Multi-site release builder.
 *
 * The brand manifest is external (JSON file passed via --manifest or
 * OPENTV_BRAND_MANIFEST); no site domains are hard-coded here.
 *
 * Manifest shape:
 *   [
 *     { "siteUrl": "https://site-a.example", "slug": "site-a", "appId": "cn.sitea.opentv", "scheme": "site-a-opentv" },
 *     { "siteUrl": "https://site-b.example", "slug": "site-b" }
 *   ]
 *
 * For each entry this script:
 *   1. runs scripts/branding-sync.mjs to fetch system_config and write brand assets
 *   2. runs the web build (npm run build)
 *   3. runs the desktop build (npm --prefix desktop run build)
 *
 * Use --only <slug> to build a single site, --skip-desktop / --skip-web for partial runs.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const arg = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
const manifestPath = arg('--manifest') || process.env.OPENTV_BRAND_MANIFEST || '';
if (!manifestPath) {
  console.error('[release-brands] --manifest <brands.json> (or OPENTV_BRAND_MANIFEST) is required.');
  process.exit(1);
}
const manifest = JSON.parse(readFileSync(path.resolve(manifestPath), 'utf8'));
if (!Array.isArray(manifest) || !manifest.length) {
  console.error('[release-brands] manifest must be a non-empty array.');
  process.exit(1);
}
const only = arg('--only');
const sites = only ? manifest.filter((entry) => entry.slug === only) : manifest;
if (!sites.length) {
  console.error(`[release-brands] no site matches --only ${only}`);
  process.exit(1);
}
const skipWeb = args.includes('--skip-web');
const skipDesktop = args.includes('--skip-desktop');
const run = (cmd, cmdArgs, cwd = ROOT, env = process.env) => {
  execFileSync(cmd, cmdArgs, { cwd, stdio: 'inherit', env, shell: process.platform === 'win32' });
};

for (const site of sites) {
  const slug = String(site.slug || '').trim();
  if (!slug) throw new Error('Each manifest entry needs a slug');
  console.log(`[release-brands] === ${slug} (${site.siteUrl}) ===`);
  const syncArgs = ['--experimental-strip-types', 'scripts/branding-sync.mjs', '--site-url', site.siteUrl, '--slug', slug];
  if (site.appId) syncArgs.push('--app-id', site.appId);
  if (site.scheme) syncArgs.push('--scheme', site.scheme);
  if (site.artifactPrefix) syncArgs.push('--artifact-prefix', site.artifactPrefix);
  if (site.winExecutableName) syncArgs.push('--win-executable', site.winExecutableName);
  if (site.shortcutName) syncArgs.push('--shortcut-name', site.shortcutName);
  run(process.execPath, syncArgs);
  if (!skipWeb) run('npm', ['run', 'build']);
  if (!skipDesktop) {
    // desktop/package.json build runs web build + esbuild + smoke; pass brand packaging env.
    const { applyBrandPackagingEnv } = await import(pathToFileURL(path.join(ROOT, 'desktop', 'scripts', 'update-channel.mjs')).href);
    const env = applyBrandPackagingEnv({ ...process.env, OPENTV_UPDATE_CHANNEL: site.updateChannel || process.env.OPENTV_UPDATE_CHANNEL || 'stable' });
    run('npm', ['--prefix', 'desktop', 'run', 'build'], ROOT, env);
    if (site.package === true) run(process.execPath, [path.join(ROOT, 'desktop', 'node_modules', 'electron-builder', 'cli.js'), '--publish', 'never'], path.join(ROOT, 'desktop'), env);
  }
  console.log(`[release-brands] ${slug} done`);
}
