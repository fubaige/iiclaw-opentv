#!/usr/bin/env node
/**
 * Fetch sub-site branding from `<site>/api/public/site-config` and generate all
 * build-time brand assets. Every sub-site build must pass `--site-url`; there
 * is no default OpenTV brand.
 *
 *   node scripts/branding-sync.mjs --site-url https://example.com \
 *     --app-id cn.example.opentv --scheme example-opentv --slug example-opentv
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { brandFromSiteConfig, validAppId, validScheme, validSiteOrigin, validSlug } from '../shared/brand-config.ts';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const arg = (name) => {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : undefined;
};
const env = process.env;

const siteUrlRaw = arg('--site-url') || env.OPENTV_BRAND_SITE_URL || env.BRANDING_SITE_URL || '';
if (!siteUrlRaw) {
  console.error('[branding-sync] --site-url (or OPENTV_BRAND_SITE_URL) is required; OpenTV has no default brand.');
  process.exit(1);
}
const siteUrl = validSiteOrigin(siteUrlRaw);
const siteHost = (() => { try { return new URL(siteUrl).hostname.toLowerCase(); } catch { return ''; } })();
// 本仓库对应主站的「生成短剧」桌面客户端；其他分站品牌构建沿用原有主站品牌。
const isIiclawMainSite = siteHost === 'iiclaw.cn' || siteHost.endsWith('.iiclaw.cn');
const desktopKeyArg = arg('--desktop') || env.OPENTV_BRAND_DESKTOP || '';
if (desktopKeyArg && desktopKeyArg !== 'iiclaw' && desktopKeyArg !== 'opentv') {
  console.error(`[branding-sync] --desktop must be "iiclaw" or "opentv", got: ${desktopKeyArg}`);
  process.exit(1);
}
const desktopKey = isIiclawMainSite ? (desktopKeyArg || 'opentv') : '';
const slug = validSlug(arg('--slug') || env.OPENTV_BRAND_SLUG || '');
const appId = validAppId(arg('--app-id') || env.OPENTV_BRAND_APP_ID || `cn.${slug}.opentv`);
const scheme = validScheme(arg('--scheme') || env.OPENTV_BRAND_SCHEME || `${slug}-opentv`);
const profileName = arg('--profile-name') || env.OPENTV_BRAND_PROFILE_NAME || slug;
const artifactPrefix = arg('--artifact-prefix') || env.OPENTV_BRAND_ARTIFACT_PREFIX || '';
const winExecutableName = arg('--win-executable') || env.OPENTV_BRAND_WIN_EXECUTABLE || '';
const shortcutName = arg('--shortcut-name') || env.OPENTV_BRAND_SHORTCUT_NAME || '';
// Each desktop client gets its own Start Menu / Desktop shortcut + icon identities.
// They must differ between 代码生视频 (OpenFilm client) and 生成短剧 (OpenTV client) so
// installing one never replaces the other's shortcuts or uninstall entries.
// 各桌面客户端拥有独立的 exe / 安装目录 / 更新产物标识，避免安装时互相覆盖。
// 显示名称（窗口标题、快捷方式、安装界面）全部动态来自主站「网站信息」的独立站点名称。
const effectiveShortcutName = shortcutName;
const effectiveWinExecutable = winExecutableName || (desktopKey === 'opentv' ? 'iiclaw-drama' : desktopKey === 'iiclaw' ? 'iiclaw-film' : '');
const effectiveArtifactPrefix = artifactPrefix || (desktopKey === 'opentv' ? 'IiclawDrama' : desktopKey === 'iiclaw' ? 'IiclawFilm' : '');
const outDir = path.resolve(ROOT, arg('--out-dir') || '');
const brandDir = path.join(outDir, 'branding');
const webPublicBrand = path.join(ROOT, 'web', 'public', 'branding');
const desktopBuild = path.join(ROOT, 'desktop', 'build');

const fail = (message) => {
  console.error(`[branding-sync] ${message}`);
  process.exit(1);
};

async function fetchWithTimeout(url, timeoutMs = 20000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { signal: controller.signal, redirect: 'follow' });
  } finally {
    clearTimeout(timer);
  }
}

const extensionOf = (url, fallback = '.png') => {
  try {
    const ext = path.extname(new URL(url).pathname).toLowerCase();
    return /^\.(png|jpe?g|webp|svg|ico|gif)$/.test(ext) ? ext : fallback;
  } catch {
    return fallback;
  }
};

async function download(url, baseName, dir) {
  const text = String(url || '').trim();
  if (!text) return null;
  const response = await fetchWithTimeout(text);
  if (!response.ok) fail(`download ${baseName} failed: HTTP ${response.status} (${text})`);
  const mime = String(response.headers.get('content-type') || '').toLowerCase();
  if (!mime.startsWith('image/')) fail(`download ${baseName} is not an image (${mime || 'unknown'})`);
  const bytes = Buffer.from(await response.arrayBuffer());
  if (!bytes.length) fail(`download ${baseName} returned an empty file`);
  if (bytes.length > 8 * 1024 * 1024) fail(`download ${baseName} exceeds 8MB`);
  const name = `${baseName}${extensionOf(text)}`;
  await writeFile(path.join(dir, name), bytes);
  return name;
}

/** Minimal ICO writer: PNG frames are valid ICO payloads on Windows Vista+. */
function writeIco(pngFrames, file) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(pngFrames.length, 4);
  let offset = 6 + pngFrames.length * 16;
  const entries = [];
  for (const { size, buffer } of pngFrames) {
    const entry = Buffer.alloc(16);
    entry.writeUInt8(size >= 256 ? 0 : size, 0);
    entry.writeUInt8(size >= 256 ? 0 : size, 1);
    entry.writeUInt8(0, 2);
    entry.writeUInt8(0, 3);
    entry.writeUInt16LE(1, 4);
    entry.writeUInt16LE(32, 6);
    entry.writeUInt32LE(buffer.length, 8);
    entry.writeUInt32LE(offset, 12);
    entries.push(entry);
    offset += buffer.length;
  }
  writeFileSync(file, Buffer.concat([header, ...entries, ...pngFrames.map((f) => f.buffer)]));
}

/** Modern ICNS container with PNG payloads (`icp4`…`ic10`). Cross-platform,
 *  so brand sync on Windows still replaces the macOS app icon. */
function writeIcns(pngFrames, file) {
  const chunks = pngFrames.map(({ type, buffer }) => {
    const chunk = Buffer.alloc(8);
    chunk.write(type, 0, 4, 'ascii');
    chunk.writeUInt32BE(8 + buffer.length, 4);
    return Buffer.concat([chunk, buffer]);
  });
  const body = Buffer.concat(chunks);
  const header = Buffer.alloc(8);
  header.write('icns', 0, 4, 'ascii');
  header.writeUInt32BE(8 + body.length, 4);
  writeFileSync(file, Buffer.concat([header, body]));
}

async function main() {
  let sharp;
  try {
    sharp = (await import('sharp')).default;
  } catch {
    const explicit = process.env.OPENTV_SHARP_PATH;
    if (explicit) {
      try {
        sharp = (await import(pathToFileURL(explicit).href)).default;
      } catch (error) {
        fail(`cannot load sharp from OPENTV_SHARP_PATH: ${error?.message || error}`);
      }
    } else {
      fail('sharp is required to generate brand icons. Install dependencies first (or set OPENTV_SHARP_PATH).');
    }
  }

  mkdirSync(brandDir, { recursive: true });
  mkdirSync(webPublicBrand, { recursive: true });
  mkdirSync(desktopBuild, { recursive: true });

  const query = desktopKey ? `?desktop=${desktopKey}` : '';
  const configUrl = `${siteUrl}/api/public/site-config${query}`;
  let siteConfig;
  try {
    const response = await fetchWithTimeout(configUrl);
    if (!response.ok) fail(`site config failed: HTTP ${response.status} ${configUrl}`);
    siteConfig = await response.json();
  } catch (error) {
    fail(`cannot read ${configUrl}: ${error?.message || error}`);
  }

  // Desktop clients each get their own site name + favicon from the main site's
  // 「系统配置 → 网站信息」 so both clients install side by side.
  if (desktopKey) {
    const entry = siteConfig?.desktopClients?.[desktopKey];
    const dedicatedName = String(entry?.name || (siteConfig?.desktopClient === desktopKey ? siteConfig.siteName : '') || '').trim();
    const dedicatedFavicon = String(entry?.favicon || (siteConfig?.desktopClient === desktopKey ? siteConfig.siteFavicon : '') || '').trim();
    if (!dedicatedName) {
      fail(`主站「网站信息」未配置桌面客户端 ${desktopKey} 的独立站点名称，已停止打包（请在超级管理员后台填写后再打包）。`);
    }
    siteConfig.siteName = dedicatedName;
    if (!dedicatedFavicon) {
      console.warn(`[branding-sync] 主站「网站信息」未配置桌面客户端 ${desktopKey} 的独立 Favicon，使用站点 LOGO 作为兜底图标。`);
    }
    siteConfig.siteFavicon = dedicatedFavicon || siteConfig.siteLogo || '';
  }

  const logo = await download(siteConfig.siteLogo, 'logo', brandDir);
  const favicon = await download(siteConfig.siteFavicon || siteConfig.siteLogo, 'favicon', brandDir);
  if (!logo) fail('site_logo is required for a sub-site build');

  const sourceForIcon = path.join(brandDir, favicon || logo);
  // Raster favicons / touch icons / app icons.
  const rasterSizes = [16, 32, 48, 180, 192, 256, 512];
  const raster = {};
  for (const size of rasterSizes) {
    raster[size] = await sharp(sourceForIcon, { density: 384 })
      .resize(size, size, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
      .png()
      .toBuffer();
  }
  // Web public assets.
  await writeFile(path.join(webPublicBrand, 'logo.png'), raster[512]);
  await writeFile(path.join(webPublicBrand, 'favicon.png'), raster[48]);
  await writeFile(path.join(webPublicBrand, 'favicon-16x16.png'), raster[16]);
  await writeFile(path.join(webPublicBrand, 'favicon-32x32.png'), raster[32]);
  await writeFile(path.join(webPublicBrand, 'apple-touch-icon.png'), raster[180]);
  await writeFile(path.join(webPublicBrand, 'icon-192.png'), raster[192]);
  await writeFile(path.join(webPublicBrand, 'icon-512.png'), raster[512]);
  writeIco(
    [16, 32, 48, 64, 128, 256].map((size) => ({ size, buffer: size === 64 || size === 128 ? raster[256] : raster[size] })),
    path.join(webPublicBrand, 'favicon.ico')
  );
  // Desktop build resources.
  await writeFile(path.join(desktopBuild, 'icon.png'), raster[512]);
  writeIco(
    [16, 24, 32, 48, 64, 128, 256].map((size) => ({ size, buffer: raster[size] || raster[256] })),
    path.join(desktopBuild, 'icon.ico')
  );
  // macOS icns: write PNG-based ICNS directly so Windows brand sync replaces the
  // app icon too; prefer iconutil on macOS when it is available.
  let icon = 'icon.ico';
  const iconSizes = [
    ['icp4', 16], ['ic11', 32], ['icp5', 32], ['ic12', 64], ['icp6', 64],
    ['ic07', 128], ['ic13', 256], ['ic08', 256], ['ic14', 512], ['ic09', 512], ['ic10', 1024],
  ];
  const icnsRaster = {};
  try {
    for (const size of new Set(iconSizes.map(([, size]) => size))) {
      icnsRaster[size] = await sharp(sourceForIcon, { density: 384 })
        .resize(size, size, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
        .png()
        .toBuffer();
    }
    let wroteViaIconutil = false;
    if (process.platform === 'darwin') {
      try {
        const { execFileSync } = await import('node:child_process');
        const iconset = path.join(desktopBuild, 'icon.iconset');
        mkdirSync(iconset, { recursive: true });
        const map = [
          [16, 'icon_16x16.png'], [32, 'icon_16x16@2x.png'], [32, 'icon_32x32.png'], [64, 'icon_32x32@2x.png'],
          [128, 'icon_128x128.png'], [256, 'icon_128x128@2x.png'], [256, 'icon_256x256.png'], [512, 'icon_256x256@2x.png'],
          [512, 'icon_512x512.png'], [1024, 'icon_512x512@2x.png'],
        ];
        for (const [size, name] of map) {
          await writeFile(path.join(iconset, name), icnsRaster[size]);
        }
        execFileSync('iconutil', ['-c', 'icns', iconset, '-o', path.join(desktopBuild, 'icon.icns')]);
        wroteViaIconutil = true;
      } catch (error) {
        console.warn(`[branding-sync] iconutil skipped: ${error?.message || error}`);
      }
    }
    if (!wroteViaIconutil) {
      writeIcns(
        iconSizes.map(([type, size]) => ({ type, buffer: icnsRaster[size] })),
        path.join(desktopBuild, 'icon.icns')
      );
    }
    icon = 'icon.icns';
  } catch (error) {
    console.warn(`[branding-sync] icon.icns skipped: ${error?.message || error}`);
  }

  const branding = brandFromSiteConfig(siteConfig, {
    siteUrl,
    appId,
    scheme,
    slug,
    profileName,
    ...(effectiveArtifactPrefix ? { artifactPrefix: effectiveArtifactPrefix } : {}),
    ...(effectiveWinExecutable ? { winExecutableName: effectiveWinExecutable } : {}),
    ...(effectiveShortcutName ? { shortcutName: effectiveShortcutName } : {}),
    ...(desktopKey ? { desktopClient: desktopKey } : {}),
    local: {
      logo: `branding/${logo}`,
      favicon: `branding/${favicon || logo}`,
      icon: icon === 'icon.icns' ? 'build/icon.icns' : 'build/icon.ico',
      iconPng: 'build/icon.png',
    },
  });
  branding.local.web = { dir: 'web/public/branding', logo: 'logo.png', favicon: 'favicon.png', ico: 'favicon.ico' };

  writeFileSync(path.join(ROOT, 'shared', 'brand.generated.json'), `${JSON.stringify(branding, null, 2)}\n`, 'utf8');
  writeFileSync(path.join(ROOT, 'desktop', 'brand.generated.json'), `${JSON.stringify(branding, null, 2)}\n`, 'utf8');
  writeFileSync(path.join(brandDir, 'branding.json'), `${JSON.stringify(branding, null, 2)}\n`, 'utf8');

  // Keep the committed NSIS brand include and desktop package metadata in sync.
  const slugUpper = branding.slug.replace(/[^a-z0-9]+/gi, '-').toUpperCase();
  // Separate shortcut / artifact names per desktop client so installing one
  // never overwrites the other client's shortcuts or download files.
  const displayShortcut = effectiveShortcutName || branding.shortcutName || branding.productName;
  // Keep display shortcut in sync with the dedicated site name from 网站信息.
  const brandNsh = [
    '# Generated by scripts/branding-sync.mjs',
    `!define BRAND_DISPLAY_NAME "${branding.productName}"`,
    `!define BRAND_CANDIDATE_DIR "${branding.productName}-Test"`,
    `!define BRAND_STABLE_APP_ID "${branding.appId}"`,
    `!define BRAND_CANDIDATE_APP_ID "${branding.appId}.candidate"`,
    `!define BRAND_DEEP_LINK_SCHEME "${branding.deepLinkScheme}"`,
    `!define BRAND_UPDATE_SCHEME "${branding.slug}-update"`,
    `!define BRAND_FILE_ASSOC_PREFIX "${slugUpper}TV"`,
    `!define BRAND_PRIMARY_ARCHIVE_EXT ".${branding.slug}.zip"`,
    `!define BRAND_WIN_EXECUTABLE "${branding.winExecutableName || branding.slug}"`,
    `!define BRAND_SHORTCUT_NAME "${displayShortcut}"`,
    '',
  ].join('\n');
  writeFileSync(path.join(desktopBuild, 'brand.nsh'), brandNsh, 'utf8');
  const desktopPkgPath = path.join(ROOT, 'desktop', 'package.json');
  const desktopPkg = JSON.parse(readFileSync(desktopPkgPath, 'utf8'));
  desktopPkg.productName = branding.productName;
  desktopPkg.description = `${branding.siteDescription || branding.productName} — desktop shell`;
  desktopPkg.homepage = branding.siteUrl;
  desktopPkg.author = branding.siteName || branding.productName;
  // NSIS shortcut display name comes from the dedicated site name (dynamic), not a fixed label.
  writeFileSync(desktopPkgPath, `${JSON.stringify(desktopPkg, null, 2)}\n`, 'utf8');

  // Rewrite the web manifest with this sub-site's name.
  const manifest = {
    name: branding.productName,
    short_name: branding.siteName.slice(0, 12),
    description: branding.siteDescription || branding.siteSlogan || branding.productName,
    start_url: '/',
    scope: '/',
    display: 'standalone',
    orientation: 'any',
    background_color: '#0d0d10',
    theme_color: '#6e56cf',
    lang: 'zh-CN',
    categories: ['video', 'productivity', 'utilities', 'entertainment'],
    icons: [
      { src: '/branding/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/branding/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any maskable' },
    ],
  };
  writeFileSync(path.join(ROOT, 'web', 'public', 'site.webmanifest'), `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');

  console.log(`[branding-sync] ${branding.productName} (${branding.slug})`);
  console.log(`[branding-sync] site=${branding.siteUrl} appId=${branding.appId} scheme=${branding.deepLinkScheme}`);
  console.log(`[branding-sync] wrote shared/brand.generated.json, desktop/brand.generated.json, desktop/branding/, web/public/branding/`);
}

main().catch((error) => fail(error?.stack || error?.message || String(error)));
