#!/usr/bin/env node
/**
 * macOS 四站点（arm64/x64）云端构建 + 自动回收到 D:\www\opentv-main\dist-desktop
 *
 * 流程：
 *   1. 触发 GitHub workflow "Build desktop clients (4 sites)"（fubaige/iiclaw-opentv, ref=main）
 *   2. 轮询 run 直到结束（约 12 分钟）
 *   3. 下载 8 个 Desktop-mac-* artifact 并解压到 dist-desktop\mac\<site>\
 *   4. 若配置了 OSS（C:\Users\Administrator\AppData\Local\Temp\opencode\oss_cfg.json），
 *      同步上传 DMG/ZIP/blockmap/latest-mac.yml 到 OSS soft/opentv/
 *
 * 用法：
 *   node scripts/release-mac-clients.mjs                 # 触发并等待回收（默认输出 dist-desktop/）
 *   node scripts/release-mac-clients.mjs --run <runId>   # 只回收已有 run
 *   node scripts/release-mac-clients.mjs --run <runId> --oss   # 回收并上传 OSS
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT_ROOT = path.join(ROOT, 'dist-desktop');
const REPO = 'fubaige/iiclaw-opentv';
const WORKFLOW = 'Build desktop clients (4 sites)';
const SITES = ['iiclaw', 'jiuye', 'kouk', 'lange'];
const ARCHES = ['arm64', 'x64'];
const TOKEN_FILE = process.env.OPENTV_GH_TOKEN_FILE || 'C:/Users/Administrator/AppData/Local/Temp/opencode/.gh-token';
const TMP = process.env.TEMP || 'C:/Users/Administrator/AppData/Local/Temp';
const OSS_CFG = process.env.OPENTV_OSS_CFG || 'C:/Users/Administrator/AppData/Local/Temp/opencode/oss_cfg.json';

const args = process.argv.slice(2);
const arg = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
const token = fs.existsSync(TOKEN_FILE) ? fs.readFileSync(TOKEN_FILE, 'utf8').trim() : '';
if (!token) { console.error(`[mac-release] missing GitHub token: ${TOKEN_FILE}`); process.exit(1); }
const H = { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'opentv-release' };

async function api(pathname, init = {}) {
  const res = await fetch('https://api.github.com' + pathname, { ...init, headers: { ...H, ...(init.headers || {}) } });
  if (!res.ok) throw new Error(`${res.status} ${pathname} ${(await res.text()).slice(0, 300)}`);
  return res;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function triggerRun() {
  const res = await api(`/repos/${REPO}/actions/workflows/build-mac-clients.yml/dispatches`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ref: 'main' }),
  });
  if (res.status !== 204) throw new Error(`dispatch failed: ${res.status}`);
  // 找到刚触发的 run（dispatch 不返回 run id）
  for (let i = 0; i < 30; i++) {
    const list = await (await api(`/repos/${REPO}/actions/workflows/build-mac-clients.yml/runs?event=workflow_dispatch&per_page=5`)).json();
    const run = (list.workflow_runs || []).find((r) => r.status !== 'completed' || Date.now() - new Date(r.created_at).getTime() < 10 * 60 * 1000);
    if (run && (run.status === 'queued' || run.status === 'in_progress' || run.status === 'waiting')) return run;
    await sleep(5000);
  }
  throw new Error('triggered run not found');
}

async function waitRun(runId) {
  for (;;) {
    const run = await (await api(`/repos/${REPO}/actions/runs/${runId}`)).json();
    console.log(`[mac-release] run ${runId} status=${run.status} conclusion=${run.conclusion || '-'}`);
    if (run.status === 'completed') return run;
    await sleep(30000);
  }
}

function extractZip(zipPath, outDir) {
  fs.rmSync(outDir, { recursive: true, force: true });
  fs.mkdirSync(outDir, { recursive: true });
  execFileSync('python', ['-c', `
import zipfile, sys, os
z = zipfile.ZipFile(sys.argv[1]); out = sys.argv[2]
for n in z.namelist():
    b = os.path.basename(n)
    if b and b.endswith(('.dmg', '.dmg.blockmap', '.zip', '.zip.blockmap', '.yml')):
        open(os.path.join(out, b), 'wb').write(z.read(n))
`, zipPath, outDir], { stdio: 'ignore' });
}

async function collect(runId) {
  fs.mkdirSync(OUT_ROOT, { recursive: true });
  const listed = await (await api(`/repos/${REPO}/actions/runs/${runId}/artifacts?per_page=100`)).json();
  const arts = (listed.artifacts || []).filter((a) => a.name.startsWith('Desktop-mac-') && !a.expired);
  if (arts.length < SITES.length * ARCHES.length) console.warn(`[mac-release] artifacts=${arts.length}/${SITES.length * ARCHES.length}`);
  for (const a of arts) {
    const m = /^Desktop-mac-(iiclaw|jiuye|kouk|lange)-(arm64|x64)$/.exec(a.name);
    if (!m) continue;
    const [, site, arch] = m;
    const dest = OUT_ROOT;
    fs.mkdirSync(dest, { recursive: true });
    const zipPath = path.join(TMP, `mac-${site}-${arch}-art.zip`);
    console.log(`[mac-release] downloading ${a.name} (${Math.round(a.size_in_bytes / 1048576)}MB)`);
    const res = await api(`/repos/${REPO}/actions/artifacts/${a.id}/zip`);
    fs.writeFileSync(zipPath, Buffer.from(await res.arrayBuffer()));
    const outDir = path.join(TMP, `mac-${site}-${arch}-extract`);
    extractZip(zipPath, outDir);
    for (const f of fs.readdirSync(outDir)) {
      // latest-mac.yml 按站点区分（iiclaw 保持通用名，其余加站点后缀）
      const target = f === 'latest-mac.yml'
        ? (site === 'iiclaw' ? `latest-mac-${arch}.yml` : `latest-mac-${arch}-${site}.yml`)
        : f;
      fs.copyFileSync(path.join(outDir, f), path.join(dest, target));
    }
    fs.rmSync(zipPath, { force: true });
    console.log(`[mac-release] placed ${a.name} -> ${dest}`);
  }
  console.log(`[mac-release] DONE -> ${OUT_ROOT}`);
}

async function uploadOss() {
  if (!fs.existsSync(OSS_CFG)) { console.log('[mac-release] no oss config, skip upload'); return; }
  const cfg = JSON.parse(fs.readFileSync(OSS_CFG, 'utf8'));
  const { accessKeyId: ak, accessKeySecret: sk, bucket } = cfg.aliyun;
  const crypto = await import('node:crypto');
  const https = await import('node:https');
  const host = `${bucket}.oss-cn-beijing.aliyuncs.com`;
  const sign = (key, type, expires) => {
    const canon = `PUT\n\n${type}\n${expires}\n/${bucket}/${key}`;
    const sig = crypto.createHmac('sha1', sk).update(canon).digest('base64');
    return `https://${host}/${key.split('/').map(encodeURIComponent).join('/')}?OSSAccessKeyId=${encodeURIComponent(ak)}&Expires=${expires}&Signature=${encodeURIComponent(sig)}`;
  };
  const upload = async (file, key, type) => {
    const expires = Math.floor(Date.now() / 1000) + 1800;
    const res = await fetch(sign(key, type, expires), { method: 'PUT', headers: { 'Content-Type': type, 'Content-Length': String(fs.statSync(file).size) }, body: fs.createReadStream(file), duplex: 'half' });
    console.log(res.status === 200 ? 'OSS OK' : 'OSS FAIL ' + res.status, key);
    if (res.status !== 200) throw new Error('oss upload failed ' + key);
  };
  for (const site of SITES) {
    const dir = OUT_ROOT;
    if (!fs.existsSync(dir)) continue;
    for (const arch of ARCHES) {
      const yml = path.join(dir, site === 'iiclaw' ? `latest-mac-${arch}.yml` : `latest-mac-${arch}-${site}.yml`);
      if (!fs.existsSync(yml)) continue;
      const text = fs.readFileSync(yml, 'utf8');
      const urls = [...new Set([...text.matchAll(/url:\s*(.+)/g)].map((x) => x[1].trim()))];
      for (const f of urls) for (const name of [f, f + '.blockmap']) {
        const local = path.join(dir, name);
        if (!fs.existsSync(local)) continue;
        const type = name.endsWith('.dmg') ? 'application/x-apple-diskimage' : name.endsWith('.zip') ? 'application/zip' : 'application/octet-stream';
        await upload(local, `soft/opentv/${name}`, type);
      }
      const ossName = site === 'iiclaw' ? `latest-mac-${arch}.yml` : `latest-mac-${arch}-${site}.yml`;
      await upload(yml, `soft/opentv/${ossName}`, 'text/yaml');
    }
  }
  console.log('[mac-release] OSS upload done');
}

const existing = arg('--run');
let runId = existing;
if (!runId) {
  console.log('[mac-release] triggering workflow ...');
  const run = await triggerRun();
  runId = run.id;
  console.log(`[mac-release] triggered run ${runId} (${run.html_url})`);
}
const final = await waitRun(runId);
if (final.conclusion !== 'success') { console.error(`[mac-release] run ${runId} failed: ${final.conclusion}`); process.exit(1); }
await collect(runId);
if (process.argv.includes('--oss')) await uploadOss();
