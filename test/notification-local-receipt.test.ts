import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync, symlinkSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes, randomUUID } from 'node:crypto';
import { Store } from '../src/storage.js';
import { createApi } from '../src/api.js';
import { saveNotificationLocalReceipt } from '../src/notification-local-receipt.js';
import { cleanNotificationLocalReceipt, listOrphanNotificationReceipts } from '../src/notification-receipt-cleanup.js';

function fixture(store: Store) {
  const project = store.createProject('Notification project');
  const other = store.createProject('Other project');
  const agent = store.createPersonalAgent(project.id, { name: 'Monitor', goal: 'Watch failures' });
  store.createPersonalAgentEventTrigger(project.id, agent.id, { eventType: 'task.failed', objective: 'Review failure',
    backgroundAllowed: false, notificationsEnabled: true, quietHours: null }, 'receipt-test-trigger');
  store.setPersonalAgentDaemonEnabled(true);
  const owner = randomUUID();
  assert.ok(store.tryAcquirePersonalAgentDaemon(owner, process.pid));
  const task = store.createTask(project.id, 'Sensitive project task content');
  const claim = store.claimNextTaskLease(project.id)!;
  assert.equal(claim.task.id, task.id);
  store.transitionTask(project.id, task.id, claim.task.revision, 'failed');
  assert.equal(store.processPersonalAgentEventTriggers(owner), 1);
  assert.equal(store.deliverDuePersonalAgentTriggerNotifications(owner), 1);
  store.releasePersonalAgentDaemon(owner);
  const item = store.listProjectInbox(project.id)!.items.find(item => item.kind === 'personal-agent-notification')!;
  assert.equal(item.kind, 'personal-agent-notification');
  return { project, other, eventId: item.eventId };
}

test('explicit authenticated local save is scoped, metadata-only and idempotent', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'echa-notice-'));
  const dbPath = join(directory, 'echa.db');
  const store = new Store(dbPath);
  try {
    const { project, other, eventId } = fixture(store);
    const token = randomBytes(32).toString('hex');
    const api = createApi(store, token);
    const path = `/v1/projects/${project.id}/inbox/notifications/${eventId}/local-receipt`;
    const request = (url: string, body: unknown, auth = true) => api.request(url, { method: 'POST',
      headers: { 'content-type': 'application/json', ...(auth ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) });
    assert.equal((await request(path, { confirmLocalSave: true }, false)).status, 401);
    assert.equal((await request(path, {})).status, 400);
    assert.equal((await request(path, { confirmLocalSave: true, path: 'elsewhere' })).status, 400);
    assert.equal((await request(path.replace(project.id, other.id), { confirmLocalSave: true })).status, 404);
    assert.equal(existsSync(dbPath + '.notification-receipts'), false);
    assert.deepEqual(await (await request(path, { confirmLocalSave: true })).json(), { state: 'delivered' });
    const content = readFileSync(join(dbPath + '.notification-receipts', eventId + '.json'), 'utf8');
    assert.ok(!content.includes('Sensitive project task content'));
    assert.equal(JSON.parse(content).eventId, eventId);
    assert.deepEqual(await (await request(path, { confirmLocalSave: true })).json(), { state: 'delivered' });
    assert.equal(store.listProjectInbox(project.id)!.items.find(item => item.kind === 'personal-agent-notification')?.localReceiptState, 'delivered');
  } finally { store.close(); rmSync(directory, { recursive: true, force: true }); }
});

test('crash before acknowledgment and partial staging recover without duplicate delivery', () => {
  const directory = mkdtempSync(join(tmpdir(), 'echa-notice-recovery-'));
  const dbPath = join(directory, 'echa.db');
  let store = new Store(dbPath);
  try {
    const { project, eventId } = fixture(store);
    const spool = dbPath + '.notification-receipts';
    // Establish the protected directory, then simulate an interrupted staging write.
    assert.throws(() => saveNotificationLocalReceipt(store, project.id, eventId, { afterLink: () => { throw new Error('crash'); } }));
    const complete = readFileSync(join(spool, eventId + '.json'));
    rmSync(join(spool, '.' + eventId + '.pending'));
    rmSync(join(spool, eventId + '.json'));
    writeFileSync(join(spool, '.' + eventId + '.pending'), complete.subarray(0, 24));
    assert.deepEqual(saveNotificationLocalReceipt(store, project.id, eventId), { state: 'delivered' });
    // Recreate the crash window after link and before the database acknowledgement.
    store.db.prepare("UPDATE notification_local_receipts SET state='pending' WHERE project_id=? AND event_id=?").run(project.id, eventId);
    rmSync(join(spool, eventId + '.json'));
    assert.throws(() => saveNotificationLocalReceipt(store, project.id, eventId, { afterLink: () => { throw new Error('crash'); } }), /SPOOL_UNAVAILABLE/u);
    assert.equal(store.listProjectInbox(project.id)!.items.find(item => item.kind === 'personal-agent-notification')?.localReceiptState, 'pending');
    store.close(); store = new Store(dbPath);
    assert.deepEqual(saveNotificationLocalReceipt(store, project.id, eventId), { state: 'delivered' });
    assert.ok(existsSync(join(spool, eventId + '.json')));
    assert.equal(existsSync(join(spool, '.' + eventId + '.pending')), false);
  } finally { store.close(); rmSync(directory, { recursive: true, force: true }); }
});

test('unrecognized staging bytes are preserved during save recovery', () => {
  const directory = mkdtempSync(join(tmpdir(), 'echa-notice-staging-'));
  const dbPath = join(directory, 'echa.db');
  const store = new Store(dbPath);
  try {
    const { project, eventId } = fixture(store);
    assert.throws(() => saveNotificationLocalReceipt(store, project.id, eventId, { afterLink: () => { throw new Error('crash'); } }));
    const staged = join(dbPath + '.notification-receipts', '.' + eventId + '.pending');
    writeFileSync(staged, 'Unrecognized user data');
    assert.throws(() => saveNotificationLocalReceipt(store, project.id, eventId), /SPOOL_UNAVAILABLE/u);
    assert.equal(readFileSync(staged, 'utf8'), 'Unrecognized user data');
  } finally { store.close(); rmSync(directory, { recursive: true, force: true }); }
});

test('conflicting final bytes are never overwritten and unsafe spool directories fail closed', () => {
  const directory = mkdtempSync(join(tmpdir(), 'echa-notice-conflict-'));
  const dbPath = join(directory, 'echa.db');
  const store = new Store(dbPath);
  try {
    const { project, eventId } = fixture(store);
    assert.throws(() => saveNotificationLocalReceipt(store, project.id, eventId, { afterLink: () => { throw new Error('crash'); } }));
    const spool = dbPath + '.notification-receipts', file = join(spool, eventId + '.json');
    // Remove the staging hard link before changing the final file.
    rmSync(join(spool, '.' + eventId + '.pending'));
    writeFileSync(file, 'different bytes');
    assert.deepEqual(saveNotificationLocalReceipt(store, project.id, eventId), { state: 'conflict' });
    assert.equal(readFileSync(file, 'utf8'), 'different bytes');
    const extra = store.createTask(project.id, 'Unused');
    assert.ok(extra.id);
  } finally { store.close(); rmSync(directory, { recursive: true, force: true }); }
});

test('a linked spool is rejected before writing to its target', () => {
  const directory = mkdtempSync(join(tmpdir(), 'echa-notice-link-'));
  const dbPath = join(directory, 'echa.db'), target = join(directory, 'target');
  const store = new Store(dbPath);
  try {
    const { project, eventId } = fixture(store);
    mkdirSync(target, { mode: 0o700 }); symlinkSync(target, dbPath + '.notification-receipts', process.platform === 'win32' ? 'junction' : 'dir');
    assert.throws(() => saveNotificationLocalReceipt(store, project.id, eventId), /SPOOL_UNAVAILABLE/u);
    assert.equal(existsSync(join(target, eventId + '.json')), false);
  } finally { store.close(); rmSync(directory, { recursive: true, force: true }); }
});

test('cleanup survives project deletion and interruption, preserving changed files', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'echa-notice-cleanup-'));
  const dbPath = join(directory, 'echa.db');
  let store = new Store(dbPath);
  try {
    const { project, other, eventId } = fixture(store);
    saveNotificationLocalReceipt(store, project.id, eventId);
    const file = join(dbPath + '.notification-receipts', eventId + '.json');
    const original = readFileSync(file);
    store.db.prepare('DELETE FROM projects WHERE id=?').run(project.id);
    assert.deepEqual(listOrphanNotificationReceipts(store), [{ projectId: project.id, eventId, state: 'pending' }]);
    assert.throws(() => cleanNotificationLocalReceipt(store, other.id, eventId), /NOTIFICATION_NOT_FOUND/u);
    writeFileSync(file, 'user changed content');
    assert.deepEqual(cleanNotificationLocalReceipt(store, project.id, eventId), { state: 'conflict' });
    assert.equal(readFileSync(file, 'utf8'), 'user changed content');
    writeFileSync(file, original);
    assert.throws(() => cleanNotificationLocalReceipt(store, project.id, eventId, { afterUnlink: () => { throw new Error('crash'); } }), /SPOOL_UNAVAILABLE/u);
    assert.equal(existsSync(file), false);
    store.close(); store = new Store(dbPath);
    assert.deepEqual(cleanNotificationLocalReceipt(store, project.id, eventId), { state: 'cleaned' });
    assert.deepEqual(listOrphanNotificationReceipts(store), []);
    assert.deepEqual(cleanNotificationLocalReceipt(store, project.id, eventId), { state: 'cleaned' });
    const token = randomBytes(32).toString('hex');
    const api = createApi(store, token);
    const path = `/v1/projects/${project.id}/inbox/notifications/${eventId}/local-receipt/cleanup`;
    const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
    assert.equal((await api.request('/v1/system/notification-receipts/orphans')).status, 401);
    assert.equal((await api.request(path, { method: 'POST', headers, body: '{}' })).status, 400);
    assert.equal((await api.request(path, { method: 'POST', headers, body: JSON.stringify({ confirmLocalCleanup: true }) })).status, 200);
  } finally { store.close(); rmSync(directory, { recursive: true, force: true }); }
});

test('explicit live cleanup prevents saving the same receipt again', () => {
  const directory = mkdtempSync(join(tmpdir(), 'echa-notice-live-cleanup-'));
  const store = new Store(join(directory, 'echa.db'));
  try {
    const { project, eventId } = fixture(store);
    saveNotificationLocalReceipt(store, project.id, eventId);
    assert.deepEqual(cleanNotificationLocalReceipt(store, project.id, eventId), { state: 'cleaned' });
    assert.equal(store.listProjectInbox(project.id)!.items.find(item => item.kind === 'personal-agent-notification')?.localReceiptState, 'cleaned');
    assert.throws(() => saveNotificationLocalReceipt(store, project.id, eventId), /NOTIFICATION_RECEIPT_CONFLICT/u);
  } finally { store.close(); rmSync(directory, { recursive: true, force: true }); }
});
