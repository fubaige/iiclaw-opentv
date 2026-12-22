#!/usr/bin/env node
/**
 * Apply a pre-built brand bundle to the working tree.
 *
 * Used by the multi-brand CI workflow so each matrix job builds one site's
 * desktop client without fetching site config or generating icons at build time.
 * Bundles live in `brands/<key>/` and are produced by `scripts/branding-sync.mjs`
 * (icons, NSIS include, web branding, brand.generated.json).
 *
 *   node scripts/apply-brand-bundle.mjs --brand iiclaw
 */
import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const arg = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
const key = arg('--brand') || process.env.BRAND_KEY || '';
if (!key || !/^[a-z0-9-]+$/.test(key)) {
  console.error('[apply-brand] --brand <key> is required');
  process.exit(1);
}
const src = path.join(ROOT, 'brands', key);
if (!existsSync(path.join(src, 'brand.generated.json'))) {
  console.error(`[apply-brand] missing brand bundle: ${src}`);
  process.exit(1);
}
const readJson = (file) => JSON.parse(readFileSync(file, 'utf8'));
const branding = readJson(path.join(src, 'brand.generated.json'));

// 1. Generated brand config read by Vite, esbuild and electron-builder.
cpSync(path.join(src, 'brand.generated.json'), path.join(ROOT, 'shared', 'brand.generated.json'));
cpSync(path.join(src, 'brand.generated.json'), path.join(ROOT, 'desktop', 'brand.generated.json'));

// 2. Desktop build resources: icons + NSIS include.
const desktopBuild = path.join(ROOT, 'desktop', 'build');
mkdirSync(desktopBuild, { recursive: true });
for (const file of ['icon.icns', 'icon.ico', 'icon.png', 'brand.nsh']) {
  cpSync(path.join(src, 'desktop', file), path.join(desktopBuild, file));
}

// 3. Desktop package metadata (smoke-pi reads package.json productName).
const pkgPath = path.join(ROOT, 'desktop', 'package.json');
const pkg = readJson(pkgPath);
pkg.productName = branding.productName;
pkg.description = `${branding.siteDescription || branding.productName} — desktop shell`;
pkg.homepage = branding.siteUrl;
pkg.author = branding.siteName || branding.productName;
writeFileSync(pkgPath, `${JSON.stringify(pkg, null, 2)}\n`, 'utf8');

// 4. Root branding folder.
const brandDir = path.join(ROOT, 'branding');
mkdirSync(brandDir, { recursive: true });
for (const file of ['branding.json', 'logo.png', 'favicon.png']) {
  cpSync(path.join(src, file), path.join(brandDir, file));
}

// 5. Web public branding + manifest.
const webBrand = path.join(ROOT, 'web', 'public', 'branding');
mkdirSync(webBrand, { recursive: true });
cpSync(path.join(src, 'web-branding'), webBrand, { recursive: true });
cpSync(path.join(src, 'site.webmanifest'), path.join(ROOT, 'web', 'public', 'site.webmanifest'));

console.log(`[apply-brand] ${key} -> ${branding.productName} (${branding.slug}, prefix ${branding.artifactPrefix}, win exe ${branding.winExecutableName})`);
