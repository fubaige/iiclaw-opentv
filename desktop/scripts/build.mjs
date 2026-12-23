import { stageMacLocalizations } from './mac-localizations.mjs';
import { resourceDeliveryOrigin } from '@powerformer/prism-client/contract';
import { testEndpointDefine } from '../../shared/test-endpoints.ts';
import assert from 'node:assert/strict';
import { endpoints } from '../src/sentry.ts';
import { collectSymbols } from './symbols.mjs';
import { generateLicenses } from './licenses.mjs';
import { buildWindowsTools } from './windows-tools.mjs';
import { signedConfigChannel, updateChannel } from './update-channel.mjs';
import { createPublicKey } from 'node:crypto';
import roots from '../config/runtime-config-roots.json' with { type: 'json' };
import { build } from 'esbuild';
import { resolveVelaCliBin } from '@powerformer/vela-cli';
import { mainBrand } from './main-brand.mjs';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { access, chmod, copyFile, cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

// 包装前解析本客户端的品牌身份：名称/图标全部来自主站「系统配置 → 网站信息」，
// 这里只解析站点地址与渠道参数，不存在硬编码的产品名或图标。
function resolveBrandSyncArgs(desktopDir) {
  let existing = {};
  try {
    existing = JSON.parse(readFileSync(join(desktopDir, '..', 'shared', 'brand.generated.json'), 'utf8'));
  } catch { /* 首次构建尚无品牌文件 */ }
  const withDefault = (value, fallback) => (String(value || '').trim() || fallback);
  const siteUrl = withDefault(
    process.env.OPENTV_BRAND_SITE_URL || existing.siteUrl,
    'https://www.iiclaw.cn',
  );
  const slug = withDefault(process.env.OPENTV_BRAND_SLUG || existing.slug, 'iiclaw-opentv');
  const appId = withDefault(process.env.OPENTV_BRAND_APP_ID || existing.appId, `cn.${slug}.opentv`);
  const scheme = withDefault(process.env.OPENTV_BRAND_SCHEME || existing.deepLinkScheme, `${slug}-opentv`);
  const host = (() => { try { return new URL(siteUrl).hostname.toLowerCase(); } catch { return ''; } })();
  // 主站客户端标识：优先沿用已生成品牌里的 desktopClient，否则主站默认 opentv。
  const desktop = process.env.OPENTV_BRAND_DESKTOP
    || existing.desktopClient
    || (host === 'iiclaw.cn' || host.endsWith('.iiclaw.cn') ? 'opentv' : '');
  const args = ['--slug', slug, '--app-id', appId, '--scheme', scheme];
  if (desktop) args.push('--desktop', desktop);
  args.push('--site-url', siteUrl);
  return args;
}

function syncBrandFromSite(desktopDir) {
  if (process.env.OPENTV_SKIP_BRAND_SYNC === '1') return;
  const script = join(desktopDir, '..', 'scripts', 'branding-sync.mjs');
  const args = ['--experimental-strip-types', script, ...resolveBrandSyncArgs(desktopDir)];
  console.log('[build] syncing brand config from site 网站信息 ...');
  execFileSync(process.execPath, args, { stdio: 'inherit', cwd: join(desktopDir, '..') });
}

// 打包前自动从主站「网站信息」读取本客户端的独立站点名称与 Favicon，生成品牌资源。
// 换名或换图标后直接重新打包即可生效；如需离线沿用已有品牌资源，设置 OPENTV_SKIP_BRAND_SYNC=1。
const desktopDirForBrand = fileURLToPath(new URL('..', import.meta.url));
syncBrandFromSite(desktopDirForBrand);

process.chdir(fileURLToPath(new URL('..', import.meta.url)));
await access('../web/dist/index.html');
for (const dir of ['dist', '.stage', 'symbols']) {
  await rm(dir, { recursive: true, force: true });
}

// Never bake a private DSN (or unrelated secret pasted into the variable)
// into a distributable. Empty and malformed values keep reporting off.
const configuredDsn = process.env.OPENTV_SENTRY_DSN?.trim() || '';
const publicDsn = endpoints(configuredDsn) ? configuredDsn : '';
const apiEnv = process.env.OPENTV_API_ENV || 'prod';
if (!['prod', 'test'].includes(apiEnv)) throw new Error('Expected OPENTV_API_ENV=prod or test');
const candidate = apiEnv === 'test';
// A switchable test binary stays on test even after switching its account to prod.
const channel = signedConfigChannel(process.env);
const rootSpki = roots[channel];
if (rootSpki !== null) {
  const key = createPublicKey({ key: Buffer.from(rootSpki, 'base64'), format: 'der', type: 'spki' });
  if (key.asymmetricKeyType !== 'ed25519' || key.export({ format: 'der', type: 'spki' }).toString('base64') !== rootSpki) {
    throw new Error('Expected Ed25519 SPKI for ' + channel);
  }
}
const environment = candidate
  ? { inject: ['src/candidate.ts'] }
  : { define: { __OPENTV_DESKTOP_ENV__: JSON.stringify({ environment: 'prod', testChannel: updateChannel(process.env) === 'test' }) } };
const common = { charset: 'utf8', sourcemap: 'external', platform: 'node', target: 'node22', bundle: true, minifyWhitespace: true, minifySyntax: true };
const testDefines = testEndpointDefine(process.env);
const desktopDefines = {
  ...environment.define, ...testDefines, __OPENTV_TEST_BUILD__: JSON.stringify(candidate),
  __OPENTV_UPDATE_CHANNEL__: JSON.stringify(updateChannel(process.env)),
  __OPENTV_NATIVE_REPORTS__: JSON.stringify(process.env.OPENTV_SENTRY_NATIVE_REPORTS === '1'),
};
const banner = { js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);" };
// Keep function names in application stack traces. The lazy diagnostics ZIP
// has its own third-party bundle and does not need name preservation.
const zipEntry = 'dist/diagnosticsZip.mjs';
await build({
  ...common, banner, minifyIdentifiers: true, format: 'esm',
  entryPoints: ['jszip'], outfile: zipEntry,
  alias: { 'readable-stream': 'node:stream' },
});
const mainBuild = await build({
  ...common,
  plugins: [mainBrand, {
    name: 'diagnostics-zip',
    setup(builder) {
      builder.onResolve({ filter: /^jszip$/ }, () => ({ path: './diagnosticsZip.mjs', external: true }));
    },
  }],
  // Use yaml's ESM distribution so the lazy Windows publisher check can
  // discard unused exports instead of bundling the entire CommonJS entry.
  alias: {
    yaml: fileURLToPath(new URL('./browser/index.js', import.meta.resolve('yaml/package.json'))),
  },
  minifyIdentifiers: true,
  keepNames: true,
  metafile: true,
  ...environment,
  define: { ...desktopDefines, __OPENTV_MAIN_PROCESS__: 'true', __OPENTV_SENTRY_DSN__: JSON.stringify(publicDsn) },
  entryPoints: { main: 'src/bootstrap.ts' },
  outdir: 'dist',
  outExtension: { '.js': '.mjs' },
  format: 'esm',
  splitting: true,
  // The Windows updater's YAML parser requires Node builtins. Give each ESM
  // chunk a module-local require, including lazy imports, never the preload.
  banner,
  external: ['electron', 'electron-updater'],
});
assert.ok(!Object.hasOwn(mainBuild.metafile.inputs, '../shared/brand.json'),
  'Main must use the projected brand constants, including through shared modules');
// Execute the emitted module. Source tests alone miss interop errors
// in split ESM chunks that would break NSIS update checks at runtime.
const publisher = Object.entries(mainBuild.metafile.outputs)
  .find(([, output]) => output.entryPoint === 'src/updatePublisher.ts')?.[0];
if (!publisher) throw new Error('Missing Windows publisher verification module');
const { verifyUpdatePublisher } = await import(pathToFileURL(publisher).href);
verifyUpdatePublisher('publisherName: [Example]');
assert.throws(() => verifyUpdatePublisher('publisherName: []'), /signing publisher/);

assert.ok(Object.values(mainBuild.metafile.outputs).some(output => output.imports.some(dep =>
  dep.kind === 'dynamic-import' && dep.external && dep.path === './diagnosticsZip.mjs')), 'Missing lazy diagnostics ZIP module');
const { default: JSZip } = await import(pathToFileURL(zipEntry).href);
const zip = new JSZip().file('manifest.json', '{"ok":true}');
const archive = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
const restored = await JSZip.loadAsync(archive);
assert.equal(await restored.file('manifest.json').async('string'), '{"ok":true}');

await build({
  ...common,
  define: { ...desktopDefines, __OPENTV_SENTRY_DSN__: JSON.stringify('') },
  entryPoints: ['src/preload.ts'],
  outfile: 'dist/preload.cjs',
  format: 'cjs',
  external: ['electron'],
});
// The migration worker has its own Node context and never imports Electron.
await build({
  ...common, minifyIdentifiers: true, keepNames: true,
  entryPoints: ['src/renderer-storage-worker.ts'],
  outfile: 'dist/renderer-storage-worker.cjs',
  format: 'cjs',
});
// The floating permission guide gets its own preload with only its actions.
await build({
  ...common,
  entryPoints: ['src/permissionGuidePreload.ts'],
  outfile: 'dist/permission-guide-preload.cjs',
  format: 'cjs',
  external: ['electron'],
});

// Bundle the server, MCP and offline packaging probe with shared chunks
// outside the asar so Electron's Node runtime needs no install at first run.
const { metafile } = await build({
  ...common,
  metafile: true,
  // The SDK embeds its own dev and internal CDN origins. Replace only those
  // literals in the dependency, keeping the production public CDN untouched.
  plugins: [{
    name: 'prism-origins',
    setup(builder) {
      const { prism } = JSON.parse(testDefines.__OPENTV_TEST_ENDPOINTS__);
      const dev = resourceDeliveryOrigin('dev');
      const internal = resourceDeliveryOrigin('prod', 'internal');
      if ([dev, internal].includes(resourceDeliveryOrigin('prod'))) throw new Error('Unexpected Prism SDK origins');
      builder.onLoad({ filter: /[\\/]@powerformer[\\/]prism-client[\\/].*\.js$/ }, async ({ path }) => ({
        contents: (await readFile(path, 'utf8'))
          .replaceAll(dev, prism)
          .replaceAll(internal, 'https://internal.example.invalid'),
        loader: 'js',
      }));
    },
  }],
  entryPoints: ['../server/index.ts', '../mcp/index.ts', '../cli/index.ts', '../server/agents/pi-smoke.ts', '../server/mcp/cleanup-cli.ts'],
  outbase: '..',
  outdir: '.stage',
  outExtension: { '.js': '.mjs' },
  format: 'esm',
  splitting: true,
  // The UMD factory hides relative require calls from esbuild.
  alias: { 'jsonc-parser': 'jsonc-parser/lib/esm/main.js' },
  // Use pi's embedded module loader and jiti/static, which bundles Babel
  // instead of requiring ../dist/babel.cjs relative to a generated chunk.
  ...environment,
  define: {
    ...environment.define, ...testDefines, PI_BUNDLED_NODE: 'true',
    __OPENTV_UPDATE_CHANNEL__: desktopDefines.__OPENTV_UPDATE_CHANNEL__,
    __OPENTV_SIGNED_CONFIG__: JSON.stringify(rootSpki ? { channel, rootSpki } : null),
  },
  // Photon reads its WASM relative to its CommonJS __dirname.
  external: ['@silvia-odwyer/photon-node'],
  chunkNames: 'chunks/[name]-[hash]',
  // CommonJS dependencies can still require Node built-ins.
  banner: { js: "import { createRequire as createSidecarRequire } from 'node:module'; globalThis.require ??= createSidecarRequire(import.meta.url);" },
});

// Keep AppImage read-ahead aligned with esbuild's static server graph.
function startupFiles(graph, dir, entries) {
  const files = new Set(entries.map(entry => dir + '/' + entry));
  for (const file of files) {
    for (const dependency of graph.outputs[file].imports) {
      if (!dependency.external && dependency.kind === 'import-statement') files.add(dependency.path);
    }
  }
  return [...files].map(file => file.slice(dir.length + 1));
}
await writeFile('.stage/startup-files.json', JSON.stringify(startupFiles(metafile, '.stage', ['server/index.mjs'])));
// The bootstrap dynamically imports main, which loads update tracking on stable builds.
const mainEntries = Object.entries(mainBuild.metafile.outputs)
  .filter(([, output]) => /^src\/(bootstrap|main|updateTracking)\.ts$/.test(output.entryPoint ?? ''))
  .map(([name]) => name.slice('dist/'.length));
if (mainEntries.length < 2) throw new Error('Missing main startup modules');
await writeFile('dist/startup-files.json', JSON.stringify(startupFiles(mainBuild.metafile, 'dist', mainEntries)));

// Pi walks up from config.js's import.meta.url to find its version. Follow
// the emitted code even if esbuild moves it out of the shared chunks.
const config = Object.keys(metafile.inputs).find(input =>
  input.endsWith('/@earendil-works/pi-coding-agent/dist/config.js'));
const configDirs = new Set();
for (const [file, output] of Object.entries(metafile.outputs)) {
  if (config && output.inputs[config]?.bytesInOutput > 0) configDirs.add(dirname(file));
}
if (!configDirs.size) throw new Error('Cannot locate bundled pi-coding-agent/dist/config.js');
for (const dir of configDirs) {
  await copyFile(join(dirname(config), '../package.json'), join(dir, 'package.json'));
}

// Desktop does not support pi codemode, Bedrock or pi OAuth. QuickJS WASM
// is only needed by codemode. Headless sessions also skip pi-tui native addons.
const photon = 'node_modules/@silvia-odwyer/photon-node';
await mkdir(join('.stage', photon), { recursive: true });
for (const file of ['package.json', 'photon_rs.js', 'photon_rs_bg.wasm', 'LICENSE.md']) {
  await copyFile(join('..', photon, file), join('.stage', photon, file));
}

// Bundled, migrated featured-template catalog + verified bundles. Shipped
// inside app-server so the sub-site client never depends on the upstream
// Prism CDN for its template library.
{
  const migrated = join('..', 'templates', 'migrated');
  await cp(migrated, join('.stage', 'templates', 'migrated'), { recursive: true });
}
await stageMacLocalizations();
// OpenDesign Cloud (legacy) sign-in uses the pinned Vela CLI binary directly.
// Keep it beside the bundled sidecar so the provider can authorize and list
// models independently from the sub-site gateway account.
{
  const vela = resolveVelaCliBin({ strict: true });
  await mkdir('.stage/connector', { recursive: true });
  await copyFile(vela, join('.stage', 'connector', process.platform === 'win32' ? 'vela.exe' : 'vela'));
}
// Optional: Windows job-object helper DLL. Builds that do not ship a MinGW toolchain
// can omit it; the sidecar falls back gracefully when the binding is absent.
if (process.platform === 'win32' && process.env.OPENTV_SKIP_WINDOWS_TOOLS !== '1') {
  try {
    buildWindowsTools('.stage');
  } catch (error) {
    console.warn('[build] desktop-tools.dll skipped:', error?.message || error);
  }
}
await writeFile('.stage/THIRD_PARTY_LICENSES', generateLicenses(process.cwd()));

const ids = await collectSymbols(['dist', '.stage', '../web/dist'], 'symbols');
await writeFile('dist/debug-ids.json', JSON.stringify(ids));
