import { createHash, randomUUID } from 'node:crypto';
import { chmod, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import brandConfig from '../../shared/brand.json' with { type: 'json' };
import generated from '../../shared/brand.generated.json' with { type: 'json' };
import baseline from '../../shared/yt-dlp.json' with { type: 'json' };

export async function resolverFile(cache, url, { sha256, size }, download = fetch) {
  const file = path.join(cache, sha256);
  const valid = data => data.length === size && createHash('sha256').update(data).digest('hex') === sha256;
  const cached = await readFile(file).catch(error => {
    if (error.code !== 'ENOENT') throw error;
  });
  if (cached && valid(cached)) return cached;

  for (let attempt = 0; ; attempt++) {
    const data = Buffer.alloc(size);
    let offset = 0;
    try {
      const res = await download(url, { signal: AbortSignal.timeout(180_000) });
      if (!res.ok) {
        await res.body?.cancel();
        throw Object.assign(new Error('Resolver download failed: HTTP ' + res.status), { status: res.status });
      }
      for await (const chunk of res.body) {
        if (chunk.length > size - offset) throw new Error('Oversized resolver asset');
        data.set(chunk, offset);
        offset += chunk.length;
      }
    } catch (error) {
      const transient = error instanceof TypeError || error.name === 'TimeoutError' ||
        [408, 429].includes(error.status) || error.status >= 500;
      if (!transient || attempt >= 2) throw error;
      await sleep(500 * 2 ** attempt);
      continue;
    }
    if (offset !== size || !valid(data)) throw new Error('Resolver asset digest mismatch');
    const tmp = file + '.' + randomUUID() + '.tmp';
    try {
      await writeFile(tmp, data, { flag: 'wx' });
      await rename(tmp, file);
    } finally {
      await rm(tmp, { force: true });
    }
    return data;
  }
}

export function resolverSourceUrl(version, { commit, releaseTag, refType } = {}) {
  if (typeof version !== 'string' || !/^\d+\.\d+\.\d+(?:-[\w.-]+)?$/.test(version)) throw new Error('Invalid desktop version');
  const tag = typeof releaseTag === 'string' ? releaseTag.trim() : '';
  if (releaseTag !== undefined && (!tag || !/^v?\d+\.\d+\.\d+(?:-[\w.-]+)?$/.test(tag))) throw new Error('Invalid release tag');
  if (commit !== undefined && (typeof commit !== 'string' || !/^[0-9a-f]{40}$/i.test(commit.trim()))) throw new Error('Invalid commit SHA');
  if (tag && tag.replace(/^v/, '') !== version) throw new Error('Release tag does not match desktop version');
  if (tag || refType === 'tag') {
    const internal = brandConfig.internal || {};
    const origin = internal.updateFeedOrigin || (() => {
      try { return new URL(generated.updateFeedUrl || generated.siteUrl).origin; } catch { return ''; }
    })();
    const updateFeedOrigin = origin;
    const updateFeedPrefix = internal.updateFeedPrefix || `${generated.slug}/desktop`;
    const channel = version.includes('-') ? 'test' : 'stable';
    return `${updateFeedOrigin}/${updateFeedPrefix}/${channel}/${version}/resolver-sources.tar`;
  }
  const sha = commit?.trim() || 'main';
  return `https://github.com/nexu-io/opentv/blob/${sha}/scripts/release/resolver-sources.py`;
}

/** @param {{ download?: typeof fetch, file?: typeof resolverFile, env?: Record<string, string> }} options */
export async function stageResolver(platform, arch, desktop = path.resolve(import.meta.dirname, '..'), options = {}) {
  const { download = fetch, file = resolverFile, env } = options;
  if (!['win32', 'darwin', 'linux'].includes(platform) ||
      !(arch === 'x64' || (platform === 'darwin' && arch === 'arm64'))) {
    throw new Error('Unsupported video resolver target');
  }
  const asset = platform === 'darwin' ? baseline.darwinDesktop : baseline[platform];
  const desktopPackage = JSON.parse(await readFile(path.join(desktop, 'package.json'), 'utf8'));
  const runtime = env ?? globalThis['process']?.env ?? {};
  const releaseTag = runtime.RELEASE_TAG?.trim() || undefined;
  const sourceUrl = resolverSourceUrl(desktopPackage.version, { releaseTag, refType: runtime.GITHUB_REF_TYPE });
  const release = 'https://github.com/yt-dlp/yt-dlp/releases/download/' + baseline.version;
  const cache = path.join(desktop, '.media-src');
  const dir = path.join(desktop, '.stage', 'resolver');
  await mkdir(cache, { recursive: true });
  // Remove artifacts from earlier targets, including obsolete Python extensions.
  await rm(dir, { recursive: true, force: true });
  await mkdir(dir, { recursive: true });
  const data = await file(cache, release + '/' + asset.name, asset, download);
  const notices = await file(cache,
    'https://raw.githubusercontent.com/yt-dlp/yt-dlp/' + baseline.version + '/THIRD_PARTY_LICENSES.txt', baseline.notices, download);
  const pyinstaller = await file(cache,
    'https://raw.githubusercontent.com/pyinstaller/pyinstaller/v' + baseline.pyinstaller.version + '/COPYING.txt', baseline.pyinstaller, download);
  await writeFile(path.join(dir, 'PyInstaller-COPYING.txt'), pyinstaller);
  if (platform === 'darwin') {
    const { stageMacResolver } = await import('./mac-resolver.mjs');
    await stageMacResolver(dir, arch, data);
  } else {
    const binary = path.join(dir, asset.name);
    await writeFile(binary, data);
    await chmod(binary, 0o755);
  }
  const license = await readFile(new URL('../licenses/yt-dlp-GPL-3.0.txt', import.meta.url));
  await writeFile(path.join(dir, 'COPYING.txt'), license);
  await writeFile(path.join(dir, 'THIRD_PARTY_LICENSES.txt'), notices);
  await writeFile(path.join(dir, 'NOTICE.txt'), [
    'yt-dlp ' + baseline.version + ' (' + asset.name + ')',
    'Standalone PyInstaller distribution, GPL-3.0-or-later. See COPYING.txt, PyInstaller-COPYING.txt and THIRD_PARTY_LICENSES.txt.',
    'Corresponding source and build scripts for this OpenTV version:',
    sourceUrl,
    'Upstream: https://github.com/yt-dlp/yt-dlp/tree/' + baseline.version,
    '',
  ].join('\n'));
}
