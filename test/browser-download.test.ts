import assert from 'node:assert/strict';
import { access, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { isAbsolute, relative, sep } from 'node:path';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { createApi } from '../src/api.js';
import { BrowserDownloadVault, MAX_BROWSER_DOWNLOAD_BYTES, readStagedBrowserDownload, withStagedBrowserDownload,
  type BrowserDownloadedFile } from '../src/browser-download.js';
import { Store } from '../src/storage.js';

function file(overrides: Partial<BrowserDownloadedFile> = {}): BrowserDownloadedFile {
  return { fileName: 'report.pdf', mediaType: 'application/pdf', bytes: Buffer.from('%PDF-1.7\nECHA'), ...overrides };
}

test('browser download staging exposes a private temporary file for the callback and removes it afterward', async () => {
  const source = file();
  let stagedPath = '';
  const result = await withStagedBrowserDownload(source, new AbortController().signal, async path => {
    stagedPath = path;
    assert.equal(isAbsolute(path), true);
    const rel = relative(tmpdir(), path);
    assert.ok(rel && rel !== '..' && !rel.startsWith(`..${sep}`));
    assert.deepEqual(await readFile(path), source.bytes);
    return 'verified';
  });
  assert.equal(result, 'verified');
  await assert.rejects(access(stagedPath));
});

test('browser download staging removes its temporary file when the callback cancels or fails', async () => {
  for (const mode of ['cancel', 'fail'] as const) {
    const controller = new AbortController();
    let stagedPath = '';
    await assert.rejects(withStagedBrowserDownload(file(), controller.signal, async path => {
      stagedPath = path;
      if (mode === 'cancel') controller.abort(new Error('cancel test'));
      throw new Error('callback failed');
    }), mode === 'cancel' ? /BROWSER_DOWNLOAD_CANCELLED/u : /BROWSER_DOWNLOAD_STAGING_FAILED/u);
    await assert.rejects(access(stagedPath));
  }
});

test('staged download rejects unsafe metadata and enforces its global byte ceiling', async () => {
  let calls = 0;
  const useFile = async () => { calls += 1; return true; };
  for (const item of [
    file({ fileName: '../report.pdf' }),
    file({ fileName: 'NUL.pdf' }),
    file({ fileName: 'wrong.txt' }),
    file({ bytes: Buffer.alloc(0) }),
    file({ bytes: Buffer.alloc(MAX_BROWSER_DOWNLOAD_BYTES + 1) })
  ]) await assert.rejects(withStagedBrowserDownload(item, new AbortController().signal, useFile), /BROWSER_DOWNLOAD_/u);
  assert.equal(calls, 0);
});

test('readback verifies staged byte identity and erases the temporary source buffer only at its caller boundary', async () => {
  const source = file();
  const staged = await readStagedBrowserDownload(source, new AbortController().signal);
  assert.equal(staged.fileName, source.fileName);
  assert.equal(staged.mediaType, source.mediaType);
  assert.deepEqual(staged.bytes, source.bytes);
  assert.deepEqual(source.bytes, Buffer.from('%PDF-1.7\nECHA'));
  staged.bytes.fill(0);
});

test('readback removes staged data when cancellation arrives after the callback returns', async () => {
  const controller = new AbortController();
  const originalThrowIfAborted = controller.signal.throwIfAborted.bind(controller.signal);
  let checks = 0;
  Object.defineProperty(controller.signal, 'throwIfAborted', { value: () => {
    checks += 1;
    if (checks === 4) controller.abort(new Error('abort after staged readback'));
    originalThrowIfAborted();
  } });
  await assert.rejects(readStagedBrowserDownload(file(), controller.signal), /BROWSER_DOWNLOAD_CANCELLED/u);
  assert.equal(controller.signal.aborted, true);
});

test('browser download vault is project/task scoped, one-use, expiring, and cleared on disposal', () => {
  let now = 1_000;
  const vault = new BrowserDownloadVault(500, () => now);
  const receipt = vault.issue('project-a', 'task-a', file());
  assert.ok(receipt);
  assert.equal(receipt.byteLength, file().bytes.byteLength);
  assert.equal(vault.consume('project-b', 'task-a', receipt.id), undefined);
  assert.equal(vault.consume('project-a', 'task-b', receipt.id), undefined);
  const first = vault.consume('project-a', 'task-a', receipt.id);
  assert.ok(first);
  assert.deepEqual(first.bytes, file().bytes);
  first.bytes.fill(0);
  assert.equal(vault.consume('project-a', 'task-a', receipt.id), undefined);

  const expiring = vault.issue('project-a', 'task-b', file());
  assert.ok(expiring);
  now += 500;
  assert.equal(vault.consume('project-a', 'task-b', expiring.id), undefined);

  const cleared = vault.issue('project-a', 'task-c', file());
  assert.ok(cleared);
  vault.dispose();
  assert.equal(vault.consume('project-a', 'task-c', cleared.id), undefined);
});

test('idle vault erases expired bytes without another request', async () => {
  const vault = new BrowserDownloadVault(30);
  try {
    const receipt = vault.issue('project-a', 'task-a', file());
    assert.ok(receipt);
    // Keep the original buffer reference to verify erasure, without calling a vault method.
    const entries = Reflect.get(vault, 'entries') as Map<string, { bytes: Buffer }>;
    const retained = entries.get(receipt.id)?.bytes;
    assert.ok(retained);
    const deadline = Date.now() + 2_000;
    while (entries.size && Date.now() < deadline) await delay(20);
    assert.equal(entries.size, 0);
    assert.ok(retained.every(byte => byte === 0));
    assert.equal(vault.consume('project-a', 'task-a', receipt.id), undefined);
  } finally { vault.dispose(); }
});

test('authenticated download API consumes a scoped handoff once and never returns it twice', async () => {
  const store = new Store(':memory:');
  const fixtureAuth = 'browser-download-route-test-token-with-at-least-32-characters';
  const vault = new BrowserDownloadVault();
  const app = createApi(store, fixtureAuth, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, vault);
  try {
    const project = store.createProject('Download route');
    const task = store.createTask(project.id, 'Save the reviewed file');
    const receipt = vault.issue(project.id, task.id, file());
    assert.ok(receipt);
    const path = `/v1/projects/${encodeURIComponent(project.id)}/tasks/${encodeURIComponent(task.id)}/browser-downloads/${receipt.id}`;
    assert.equal((await app.request(path)).status, 401);
    assert.equal((await app.request(path, { headers: { authorization: `Bearer ${fixtureAuth}` } })).status, 200);
    const response = await app.request(path, { headers: { authorization: `Bearer ${fixtureAuth}` } });
    assert.equal(response.status, 404);

    const otherTask = store.createTask(project.id, 'A different task');
    const secondReceipt = vault.issue(project.id, task.id, file());
    assert.ok(secondReceipt);
    const wrongTaskPath = `/v1/projects/${encodeURIComponent(project.id)}/tasks/${encodeURIComponent(otherTask.id)}/browser-downloads/${secondReceipt.id}`;
    assert.equal((await app.request(wrongTaskPath, { headers: { authorization: `Bearer ${fixtureAuth}` } })).status, 404);
    const exactResponse = await app.request(path.replace(receipt.id, secondReceipt.id), { headers: { authorization: `Bearer ${fixtureAuth}` } });
    assert.equal(exactResponse.status, 200);
    assert.equal(exactResponse.headers.get('cache-control'), 'private, no-store');
    assert.equal(exactResponse.headers.get('content-type'), 'application/pdf');
    assert.equal(exactResponse.headers.get('content-length'), String(file().bytes.byteLength));
    assert.equal(exactResponse.headers.get('x-content-type-options'), 'nosniff');
    assert.deepEqual(Buffer.from(await exactResponse.arrayBuffer()), file().bytes);
    assert.equal((await app.request(path.replace(receipt.id, secondReceipt.id), { headers: { authorization: `Bearer ${fixtureAuth}` } })).status, 404);
  } finally {
    app.dispose();
    store.close();
  }
});
