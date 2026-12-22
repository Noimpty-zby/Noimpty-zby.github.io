import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { PrivateStore } from '../../../server/lib/store.mjs';

async function fixture(t) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'nanaly-recovery-'));
  const store = await new PrivateStore(directory).init();
  t.after(async () => { await store.close(); await fs.rm(directory, { recursive: true, force: true }); });
  return store;
}

test('a temporary read failure cannot roll back a good primary to an older backup', async t => {
  const store = await fixture(t);
  await store.putState(0, { notes: ['previous'] });
  await store.putState(1, { notes: ['current'] });
  await store.close();
  const file = path.join(store.directory, 'state.json');
  const read = fs.readFile;
  const primary = await read(file);
  const failed = t.mock.method(fs, 'readFile', async (target, ...args) => {
    if (target === file) throw Object.assign(new Error('temporary disk error'), { code: 'EIO' });
    return read(target, ...args);
  });
  await assert.rejects(store.init(), { code: 'EIO' });
  failed.mock.restore();
  assert.deepEqual(await read(file), primary);
  assert.equal(store.recovered, false);
  await store.close();
  await store.init();
  assert.deepEqual(store.getState(), { revision: 2, data: { notes: ['current'] } });
});

test('a damaged primary is never rotated over the last valid backup', async t => {
  const store = await fixture(t);
  await store.putPrivateContent('profile', 0, 'previous');
  await store.putPrivateContent('profile', 1, 'current');
  const file = path.join(store.directory, 'private-profile.json');
  const backup = await fs.readFile(file + '.bak');
  const damaged = JSON.parse(await fs.readFile(file, 'utf8'));
  damaged.value.data = 'wrong checksum';
  await fs.writeFile(file, JSON.stringify(damaged));
  await assert.rejects(store.putPrivateContent('profile', 2, 'next'), { code: 'STORE_CORRUPT' });
  assert.deepEqual(await fs.readFile(file + '.bak'), backup);
  assert.equal(store.getPrivateContent('profile').revision, 2);
  await store.close();
  await store.init();
  assert.equal(store.recovered, true);
  assert.deepEqual(store.getPrivateContent('profile'), { revision: 1, data: 'previous' });
  assert.deepEqual(await fs.readFile(file), backup);
});

test('a failed repair preserves the backup and is not reported as a successful recovery', async t => {
  const store = await fixture(t);
  await store.putState(0, { notes: ['previous'] });
  await store.putState(1, { notes: ['current'] });
  const file = path.join(store.directory, 'state.json');
  await fs.rm(file);
  const backup = await fs.readFile(file + '.bak');
  const rename = fs.rename;
  const failed = t.mock.method(fs, 'rename', async (from, to) => {
    if (to === file) throw Object.assign(new Error('no space'), { code: 'ENOSPC' });
    return rename(from, to);
  });
  await assert.rejects(store.readRecord('state', null), { code: 'ENOSPC' });
  failed.mock.restore();
  assert.equal(store.recovered, false);
  assert.deepEqual(await fs.readFile(file + '.bak'), backup);
  assert.deepEqual(await store.readRecord('state', null), { revision: 1, data: { notes: ['previous'] } });
  assert.equal(store.recovered, true);
});

test('queued writes take their own copy of the validated state, event and run', async t => {
  const store = await fixture(t);
  const state = { notes: ['original'] };
  const event = { detail: 'initial event' };
  const run = { stdout: 'initial output' };
  const writes = [store.putState(0, state), store.appendEvent(event), store.saveRun(run)];
  state.notes = 'invalid';
  event.detail = run.stdout = 'edited in queue';
  const [, returned] = await Promise.all(writes);
  returned.detail = event.detail = 'edited after save';
  const expected = { revision: 2, data: { notes: ['original'], events: [{ detail: 'initial event' }] } };
  assert.deepEqual(store.getState(), expected);
  assert.deepEqual(await store.readRecord('state'), expected);
  assert.deepEqual(store.history.runs, [{ stdout: 'initial output' }]);
});

test('workspace results cannot change the revision held by the store', async t => {
  const store = await fixture(t);
  const created = await store.resetWorkspace(null, 'linux');
  const id = created.workspaceId;
  created.revision = 99;
  assert.equal(store.getWorkspace(id).revision, 0);
  const saved = await store.commitWorkspace(store.getWorkspace(id), Buffer.from('saved'));
  saved.revision = 99;
  assert.equal(store.getWorkspace(id).revision, 1);
});

test('cancellation during snapshot writing leaves no discarded bytes', async t => {
  const store = await fixture(t);
  const created = await store.resetWorkspace(null, 'linux');
  const workspace = await store.commitWorkspace(created, Buffer.from('saved'));
  const id = workspace.workspaceId;
  const controller = new AbortController();
  const rename = fs.rename;
  t.mock.method(fs, 'rename', async (from, to) => {
    await rename(from, to);
    if (to.endsWith('.snapshot')) controller.abort();
  });
  await assert.rejects(store.commitWorkspace(workspace, Buffer.from('cancelled'), { signal: controller.signal }), { code: 'RUN_CANCELLED' });
  assert.equal(store.getWorkspace(id).revision, 1);
  assert.deepEqual(await fs.readdir(path.join(store.directory, 'workspaces')), [path.basename(store.snapshotPath(workspace))]);
  assert.equal(await fs.readFile(store.snapshotPath(workspace), 'utf8'), 'saved');
});
