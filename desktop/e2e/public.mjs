import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createWriteStream } from 'node:fs';
import { appendFile, mkdtemp, readFile, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { inspectRelease, sha256 } from '../../scripts/release/manifest.ts';

// Use the independent GitHub asset digest, never a checksum from the same CDN.
const manifest = inspectRelease(JSON.parse(await readFile(process.argv[2], 'utf8')));
assert.equal(manifest.channel, 'stable');
const platform = process.platform === 'win32' ? 'win-x64' : 'mac-' + process.arch;
const file = manifest.files.find(asset => asset.platform === platform);
assert.ok(file);
const dir = await mkdtemp(join(tmpdir(), 'desktop-release-'));
const path = join(dir, file.name);
const response = await fetch(file.url, { redirect: 'error', signal: AbortSignal.timeout(300_000) });
assert.equal(response.status, 200);
await pipeline(response.body, createWriteStream(path, { flags: 'wx' }));
assert.equal((await stat(path)).size, file.size);
assert.equal(await sha256(path), file.sha256);
if (process.platform === 'darwin') {
  execFileSync('codesign', ['--verify', '--strict', '-R=anchor apple generic and certificate leaf[field.1.2.840.113635.100.6.1.13] exists', path]);
  execFileSync('xcrun', ['stapler', 'validate', path]);
} else {
  execFileSync('pwsh', ['-NoProfile', '-Command',
    "if ((Get-AuthenticodeSignature -LiteralPath $env:CHECK_INSTALLER).Status -ne 'Valid') { exit 1 }"],
  { env: { ...process.env, CHECK_INSTALLER: path } });
}
console.log('Verified', file.name, file.sha256);
if (process.env.GITHUB_OUTPUT) await appendFile(process.env.GITHUB_OUTPUT, 'path=' + path + '\nversion=' + manifest.version + '\n');
