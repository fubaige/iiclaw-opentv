import assert from 'node:assert/strict';
import childProcess from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer, request } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { gzipSync } from 'node:zlib';
import { CancellationToken } from 'builder-util-runtime';
import { MacUpdater } from 'electron-updater/out/MacUpdater.js';
import { ElectronHttpExecutor } from 'electron-updater/out/electronHttpExecutor.js';
import { observeDownloadMode } from '../src/updateDownloads.ts';

// Use the real Mac ZIP task, differential planner, full fallback and digest
// streams. Substitute the native host, network transport and final staging.
test('Mac single-range ZIP fallback still requires a valid full digest', async t => {
  t.mock.method(childProcess, 'execFileSync', () => '');
  const dir = await mkdtemp(path.join(tmpdir(), 'zip-transfer-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const destination = path.join(dir, 'new.zip');
  await writeFile(path.join(dir, 'update.zip'), 'AAAABBBB');
  const info = { url: 'new.zip', size: 8, sha512: createHash('sha512').update('AAAACCCC').digest('base64') };
  const trace = [];
  let status, corrupt;
  const server = createServer((req, res) => {
    if (req.url.endsWith('.blockmap')) {
      const files = [{ name: 'file', offset: 0, sizes: [4, 4], checksums: ['a', req.url] }];
      return res.end(gzipSync(JSON.stringify({ version: '2', files })));
    }
    trace.push(req.headers.range ?? 'full');
    if (!req.headers.range) return res.end(corrupt ? 'BADBYTES' : 'AAAACCCC');
    if (status === 206) res.setHeader('Content-Range', 'bytes 4-7/8');
    res.writeHead(status).end(status === 206 ? 'CCCC' : status === 200 ? 'AAAACCCC' : '');
  }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const url = new URL('http://127.0.0.1:' + server.address().port + '/new.zip');
  const provider = {
    resolveFiles: () => [{ url, info }], isUseMultipleRangeRequest: false,
    getBlockMapFiles: () => ['old', 'new'].map(name => new URL(name + '.blockmap', url)),
  };
  const httpExecutor = Object.assign(new ElectronHttpExecutor(), {
    createRequest: (options, callback) => request({ ...options, agent: false }, callback),
  });
  for (const [response, invalid] of [[206, false], [200, false], [416, false], [416, true]]) {
    status = response;
    corrupt = invalid;
    let mode;
    const cancellationToken = new CancellationToken();
    const updater = {
      _logger: observeDownloadMode({ info() {}, warn() {}, error() {} }, value => { mode = value; }),
      debug() {}, app: { version: '1' }, httpExecutor,
      downloadedUpdateHelper: { cacheDir: dir, cacheDirForPendingUpdate: path.join(dir, 'pending') },
      listenerCount: () => 1, emit() {},
      differentialDownloadInstaller: MacUpdater.prototype.differentialDownloadInstaller,
      executeDownload: ({ task }) => task(destination, { cancellationToken, sha512: info.sha512 }),
    };
    const transfer = MacUpdater.prototype.doDownloadUpdate.call(updater, {
      cancellationToken, updateInfoAndProvider: { provider, info: { version: '2' } },
    });
    if (invalid) await assert.rejects(transfer, /checksum mismatch/);
    else {
      await transfer;
      assert.equal(await readFile(destination, 'utf8'), 'AAAACCCC');
    }
    assert.deepEqual(trace.splice(0), response === 206 ? ['bytes=4-7'] : ['bytes=4-7', 'full']);
    assert.equal(mode, response === 206 ? 'delta' : 'fallback');
  }
});
