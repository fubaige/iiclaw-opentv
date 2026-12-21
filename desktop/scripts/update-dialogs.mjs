import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { nativeStrings } from '../src/i18n.ts';

const strings = nativeStrings['en-US'];

export function testUpdateDialogs({ readyFixture, requiredOffer, readyOffer, tick }) {
  test('a disabled notification cannot restart the app through a stale activation', async t => {
    for (const platform of ['win32', 'darwin']) {
      const f = await readyFixture(t, platform, 'failed', { notificationError: 'not allowed' });
      f.result.resolve(readyOffer);
      await f.updates.check('startup');
      await tick();
      f.toast.emit('click');
      f.toast.emit('action');
      if (platform === 'win32') f.activate({ type: 'click', arguments: f.toast.toastXml.match(/launch="([^"]+)"/)[1] });
      await tick();
      assert.ok(!f.actions.includes('restart'));
      assert.equal(f.reports.filter(e => e.error_category === 'notification_disabled').length, 1);
      await f.bridge.updateReadyAction('restart', '0.1.1', 'settings');
      await tick();
      assert.deepEqual(f.actions.slice(-3), ['save', 'stop', 'restart']);
    }
  });


  test('required dialog load failure shows a staged banner and retries after 30 seconds', async t => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    let attempts = 0;
    const f = await readyFixture(t, 'win32', 'silent', {
      readiness: ['idle'], responses: ['escape', 'escape'],
      onImport(id) {
        if (id === './updatePrompts.ts' && ++attempts === 1) throw new Error('Missing dialog chunk');
      },
    });
    f.result.resolve(requiredOffer);
    await f.updates.check('startup');
    await tick();
    assert.equal(f.updates.mandatory, true);
    assert.deepEqual(f.errors, [strings.required('0.1.1')]);
    const log = await readFile(join(f.logs, 'updater.log'), 'utf8');
    assert.match(log, /update_dialog_unavailable/);
    assert.doesNotMatch(log, /Missing dialog chunk/);
    assert.deepEqual(f.states.at(-1), { version: '0.1.1', dismissed: false });
    t.mock.timers.tick(29_999);
    await tick();
    assert.equal(attempts, 1);
    t.mock.timers.tick(1);
    await tick();
    assert.equal(attempts, 2);
    assert.equal(f.dialogs[0].message, strings.required('0.1.1'));
    assert.equal(f.states.at(-1), null);
    assert.equal(f.updates.mandatory, true);
  });

  test('manual dialog load failure gives a native notice without rejecting the check', async t => {
    const f = await readyFixture(t, 'darwin', 'silent', {
      onImport(id) {
        if (id === './updatePrompts.ts') throw new Error('Missing dialog chunk');
      },
    });
    f.result.resolve(null);
    await f.updates.check('manual');
    assert.deepEqual(f.errors, [strings.checkFailed]);
    assert.equal(f.updates.manual, false);
    f.updater.checkForUpdates = async () => ({ isUpdateAvailable: false });
    await f.updates.check('manual');
    assert.deepEqual(f.errors, [strings.checkFailed, strings.upToDate]);
  });

  test('shutdown suppresses both dialog imports and pending load failure notices', async t => {
    let options, attempts = 0;
    const stopping = Promise.withResolvers();
    const f = await readyFixture(t, 'win32', 'silent', {
      stopping,
      onUpdateOptions(value) { options = value; },
      onImport(id) {
        if (id === './updatePrompts.ts') {
          attempts++;
          f.window.emit('closed');
          f.app.quit();
          throw new Error('Late dialog failure');
        }
      },
    });
    const notice = options.notify('failed');
    await tick();
    assert.equal(attempts, 1);
    assert.ok(f.actions.includes('stop'));
    await notice;
    assert.equal(await options.required('0.1.1', true, 'https://example.invalid/'), undefined);
    await options.notify('failed');
    assert.equal(attempts, 1);
    assert.deepEqual(f.errors, []);
    assert.deepEqual(f.dialogs, []);
    stopping.resolve();
    await tick();
  });
}
