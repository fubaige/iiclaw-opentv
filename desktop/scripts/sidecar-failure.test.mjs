import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { EventEmitter, once } from 'node:events';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { recordCleanup, sidecarFacts, sidecarFailure } from '../src/sidecar-failure.ts';
import { waitForSidecar } from '../src/sidecar-ipc.ts';

test('readiness records only the first terminal IPC event and bounded facts', async () => {
  for (const [event, data, expected] of [
    ['exit', [0, null], { sidecar_failure: 'exit', sidecar_stop_action: 'none', sidecar_exit: 'zero' }],
    ['exit', [42, null], { sidecar_failure: 'exit', sidecar_stop_action: 'none', sidecar_exit: 'nonzero' }],
    ['exit', [null, 'SIGABRT'], { sidecar_failure: 'exit', sidecar_stop_action: 'none', sidecar_exit: 'SIGABRT' }],
    ['exit', [null, 'private'], { sidecar_failure: 'exit', sidecar_stop_action: 'none', sidecar_exit: 'other' }],
    ['error', [Object.assign(Error('private'), { code: 'private' })], { sidecar_failure: 'ipc', sidecar_errno: 'other' }],
    ['disconnect', [], { sidecar_failure: 'disconnect' }],
    ['message', [{ type: 'opentv:ready', url: 'http://127.0.0.1:0' }], { sidecar_failure: 'origin' }],
    ['message', [{ type: 'opentv:ready', url: 'http://127.0.0.1:8888/private' }], { sidecar_failure: 'origin' }],
    ['timeout', [], { sidecar_failure: 'timeout' }],
  ]) {
    const child = Object.assign(new EventEmitter(), { pid: 1 });
    const result = waitForSidecar(child, '', 10);
    if (event !== 'timeout') {
      child.emit(event, ...data);
      child.emit('exit', null, 'SIGKILL');
    }
    await assert.rejects(result, error => {
      assert.deepEqual(sidecarFacts(error), expected);
      return true;
    });
    assert.deepEqual(child.eventNames(), []);
  }
});

test('only a startup fault can supply an allowlisted errno and cannot settle readiness', async () => {
  for (const errno of ['EADDRINUSE', 'private', { message: 'private' }]) {
    const child = new EventEmitter();
    const result = waitForSidecar(child, '');
    child.emit('message', { type: 'fault', reason: 'uncaught_exception', errno: 'EACCES' });
    child.emit('message', { type: 'fault', reason: 'startup_failed', errno });
    child.emit('message', { type: 'fault', reason: 'startup_failed', errno: 'EPERM' });
    child.emit('disconnect');
    await assert.rejects(result, error => {
      assert.deepEqual(sidecarFacts(error), {
        sidecar_failure: 'disconnect', sidecar_errno: errno === 'EADDRINUSE' ? errno : 'other',
      });
      return true;
    });
  }
});

test('cleanup details never replace the startup failure or its original category', () => {
  for (const [action, stop, expected, exit] of [
    ['kill', { code: 0, signal: null, forced: false }, 'unconfirmed', 'zero'],
    ['kill', { code: null, signal: 'SIGKILL', forced: true }, 'forced', 'SIGKILL'],
    ['term', { code: null, signal: 'SIGKILL' }, 'abnormal', 'SIGKILL'],
    ['term', { code: null, signal: 'SIGTERM' }, 'abnormal', 'SIGTERM'],
    ['shutdown', { code: 1, signal: null }, 'abnormal', 'nonzero'],
    ['shutdown', { code: 0, signal: null }, 'clean', 'zero'],
    ['kill', 'unconfirmed', 'unconfirmed', undefined],
  ]) {
    const cause = Object.assign(Error('private'), { code: 'EADDRNOTAVAIL' });
    const error = sidecarFailure('port', cause);
    recordCleanup(error, action, stop);
    assert.equal(error, cause);
    assert.deepEqual(sidecarFacts(error), {
      sidecar_failure: 'port', sidecar_errno: 'EADDRNOTAVAIL', sidecar_cleanup: expected,
      sidecar_stop_action: action, ...(exit && { sidecar_exit: exit }),
    });
  }
});

test('real desktop IPC across fresh, existing and legacy configs, then a failed bind', async t => {
  const home = await mkdtemp(join(tmpdir(), 'Open TV é-'));
  const config = join(home, 'config.json');
  const busy = createServer();
  t.after(async () => {
    busy.close();
    await rm(home, { recursive: true, force: true, maxRetries: 5 });
  });
  busy.listen(0, '127.0.0.1');
  await once(busy, 'listening');

  async function launch(port) {
    const child = fork(new URL('../../server/index.ts', import.meta.url), [], {
      cwd: home, execArgv: ['--experimental-strip-types'], stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
      env: {
        HOME: home, USERPROFILE: home, SystemRoot: process.env.SystemRoot, PATH: '',
        TMPDIR: home, TEMP: home, TMP: home, CI: 'true', OPENTV_TELEMETRY: '0',
        OPENTV_PARENT_PID: String(process.pid), OPENTV_DESKTOP_APP: '1', OPENTV_PORT: String(port),
        OPENTV_PROJECTS_DIR: join(home, 'projects'), OPENTV_CONFIG_PATH: config,
      },
    });
    const closed = new Promise(resolve => child.once('close', resolve));
    try {
      const ready = waitForSidecar(child, port ? 'http://127.0.0.1:' + port : '', 20_000);
      if (port) {
        await assert.rejects(ready, error => {
          const facts = sidecarFacts(error);
          assert.ok(['exit', 'disconnect'].includes(facts.sidecar_failure));
          assert.equal(facts.sidecar_errno, 'EADDRINUSE');
          return true;
        });
      } else {
        assert.match((await ready).url, /^http:\/\/127\.0\.0\.1:\d+$/);
      }
    } finally {
      const kill = setTimeout(() => child.kill('SIGKILL'), 5000);
      if (child.connected) child.send('opentv:shutdown', () => {});
      await closed;
      clearTimeout(kill);
    }
    assert.equal(await closed, port ? 1 : 0);
  }

  await launch(0);
  await writeFile(config, JSON.stringify({ settings: { locale: 'en', theme: 'dark' } }));
  await launch(0);
  await writeFile(config, JSON.stringify({ locale: 'en', theme: 'light' }));
  await launch(0);
  await launch(busy.address().port);
});
