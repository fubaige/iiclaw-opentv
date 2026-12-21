// node scripts/product-size.mjs <dist> [--check | external Vite manifest]
// --check runs after vite build --manifest. Leave the manifest outside the shipment.
import { mkdirSync, readFileSync, readdirSync, renameSync } from 'node:fs';
import { dirname, extname, join, relative, sep } from 'node:path';
import { gzipSync } from 'node:zlib';

const [, , dir = 'packages/opentv/dist', input] = process.argv;
const check = input === '--check';
const manifestFile = check ? join(dir, '..', 'node_modules/.vite/opentv-manifest.json') : input;
if (check) {
  mkdirSync(dirname(manifestFile), { recursive: true });
  renameSync(join(dir, '.vite/manifest.json'), manifestFile);
}

const maxImageBytes = 100 * 1024; // Raw size. Small icons are allowed.
const violations = [];
function checkMedia(file, contents) {
  if (/\.(mp4|webm|mov|gif)$/i.test(file) ||
      (/\.(png|jpe?g)$/i.test(file) && contents.length > maxImageBytes)) {
    violations.push(`Unexpected media file: ${file}`);
  }
  // Vite library mode can hide the same media in JavaScript or CSS.
  if (/\.(?:[cm]?js|css)$/i.test(file)) {
    for (const [, type, data] of contents.toString().matchAll(/data:(video\/[^;,]+|image\/(?:gif|png|jpe?g));base64,([a-z0-9+/=]+)/gi)) {
      if (/^(?:video\/|image\/gif)/i.test(type) || Buffer.byteLength(data, 'base64') > maxImageBytes) {
        violations.push(`Unexpected inline media in ${file}`);
        break;
      }
    }
  }
}

const sizes = new Map();
for (const entry of readdirSync(dir, { recursive: true, withFileTypes: true })) {
  if (!entry.isFile() || extname(entry.name) === '.map') continue;
  const file = join(entry.parentPath, entry.name);
  const name = relative(dir, file).split(sep).join('/');
  const contents = readFileSync(file);
  if (check) checkMedia(name, contents);
  sizes.set(name, { file: name, raw: contents.length, gzip: gzipSync(contents, { level: 9 }).length });
}
const total = [...sizes.values()].reduce((sum, asset) => sum + asset.gzip, 0);
console.log(`All non-map files: ${total} gzip bytes (current od-app calculation)`);
console.table([...sizes.values()].sort((a, b) => b.gzip - a.gzip).slice(0, 12));

if (check && total > 2_000_000) violations.push(`Whole dist: ${total} gzip bytes exceeds 2000000`);
if (manifestFile) {
  const manifest = JSON.parse(readFileSync(manifestFile, 'utf8'));
  const files = new Set();
  function visit(key) {
    const chunk = manifest[key];
    if (!chunk) throw new Error(`Unknown Vite manifest key: ${key}`);
    if (files.has(chunk.file)) return;
    files.add(chunk.file);
    for (const css of chunk.css ?? []) files.add(css);
    for (const dependency of chunk.imports ?? []) visit(dependency);
  }
  for (const [key, chunk] of Object.entries(manifest)) {
    // Library mode with cssCodeSplit=false lists a separate style.css asset.
    if (chunk.isEntry || key === 'style.css') visit(key);
  }
  if (!Object.values(manifest).some(chunk => chunk.isEntry)) throw new Error('No entry in Vite manifest');
  const assets = [];
  for (const file of files) {
    if (!sizes.has(file)) throw new Error(`Missing entry asset: ${file}`);
    assets.push(sizes.get(file));
  }
  const raw = assets.reduce((sum, asset) => sum + asset.raw, 0);
  const gzip = assets.reduce((sum, asset) => sum + asset.gzip, 0);
  console.log(`Entry + static imports and CSS: ${raw} raw / ${gzip} gzip bytes (${files.size} files)`);
  console.table(assets.sort((a, b) => b.gzip - a.gzip).slice(0, 12));

  if (check && gzip > 102_400) violations.push(`First load: ${gzip} gzip bytes exceeds 102400`);

  // Guard the actual graph. A separate output file can still be eagerly imported.
  if (Object.keys(manifest).some(key => /@powerformer\/(?:tracert|lens)\/|\/tracert-client\.ts$/.test(key))) {
    throw new Error('Mounted product must not ship the standalone tracking SDK');
  }
  for (const name of ['SettingsCenter', 'ProjectSwitcher']) {
    const chunk = Object.values(manifest).find(asset => asset.name === name);
    if (!chunk || files.has(chunk.file)) throw new Error(`Expected lazy ${name} chunk`);
  }
}

if (violations.length) throw new Error(violations.join('\n'));
