/**
 * Download the macOS artifacts of a workflow run, unpack them into
 * dist-desktop/ and upload to OSS.
 *
 * Usage: node fetch-mac-artifacts.mjs <runId>
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const RUN_ID = process.argv[2];
if (!RUN_ID) { console.error('usage: node fetch-mac-artifacts.mjs <runId>'); process.exit(1); }
const token = fs.readFileSync('C:/Users/Administrator/AppData/Local/Temp/opencode/.gh-token', 'utf8').trim();
const TMP = 'C:/Users/Administrator/AppData/Local/Temp/opencode';
const BRANDS = 'D:/www/opentv-main/dist-desktop';

async function api(pathname) {
  const res = await fetch('https://api.github.com' + pathname, {
    headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' },
  });
  if (!res.ok) throw new Error(`${res.status} ${pathname} ${await res.text()}`);
  return res;
}

const listed = await (await api(`/repos/fubaige/iiclaw-opentv/actions/runs/${RUN_ID}/artifacts?per_page=50`)).json();
const arts = (listed.artifacts || []).filter((a) => a.name.startsWith('Desktop-mac-'));
console.log('artifacts:', arts.map((a) => `${a.name}(${Math.round(a.size_in_bytes / 1048576)}MB)`).join(', '));
if (!arts.length) { console.error('no Desktop-mac-* artifacts found'); process.exit(1); }

for (const a of arts) {
  const m = /^Desktop-mac-(iiclaw|jiuye|kouk|lange)-(arm64|x64)$/.exec(a.name);
  if (!m) { console.log('skip', a.name); continue; }
  const [, site, arch] = m;
  const zipPath = path.join(TMP, `mac-${site}-${arch}-art.zip`);
  console.log(`downloading ${a.name} (${Math.round(a.size_in_bytes / 1048576)}MB) -> ${zipPath}`);
  const res = await api(`/repos/fubaige/iiclaw-opentv/actions/artifacts/${a.id}/zip`);
  const buf = Buffer.from(await res.arrayBuffer());
  fs.writeFileSync(zipPath, buf);

  // Extract like the old extract_mac_019b.cjs did: flat DMG/ZIP/blockmap/latest-mac.yml.
  const dest = BRANDS;
  fs.mkdirSync(dest, { recursive: true });
  const outDir = path.join(TMP, `mac-${site}-${arch}-extract`);
  fs.rmSync(outDir, { recursive: true, force: true });
  fs.mkdirSync(outDir, { recursive: true });
  execFileSync('python', ['-c', `
import zipfile, sys, os
z = zipfile.ZipFile(sys.argv[1])
out = sys.argv[2]
for n in z.namelist():
    base = os.path.basename(n)
    if base and base.endswith(('.dmg', '.dmg.blockmap', '.zip', '.zip.blockmap', '.yml')):
        with open(os.path.join(out, base), 'wb') as f:
            f.write(z.read(n))
        print('extracted', base)
`, zipPath, outDir], { stdio: 'inherit' });
  for (const f of fs.readdirSync(outDir)) {
    const target = f === 'latest-mac.yml'
      ? (site === 'iiclaw' ? `latest-mac-${arch}.yml` : `latest-mac-${arch}-${site}.yml`)
      : f;
    fs.copyFileSync(path.join(outDir, f), path.join(dest, target));
  }
  console.log(`placed ${a.name} into ${dest}`);
}
console.log('DONE download+extract; now run OSS upload');
