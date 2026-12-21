import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, mkdirSync, renameSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { Value } from 'typebox/value';
import { Store } from '../src/storage.js';
import { synchronizeProjectKnowledge } from '../src/knowledge-index.js';
import { KnowledgeRefresh } from '../src/knowledge-refresh.js';
import { knowledgeRefreshStatusSchema } from '../src/knowledge-refresh-contracts.js';
import { createApi } from '../src/api.js';

test('explicit refresh approval persists, updates only its project and rejects replaced roots after restart', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'echa-knowledge-refresh-')), root = join(dir, 'workspace'), db = join(dir, 'echa.db');
  mkdirSync(root); writeFileSync(join(root, 'a.md'), 'First statement.');
  let store = new Store(db), now = 0;
  let refresh = new KnowledgeRefresh(store, { allowedRoot: async () => dir, intervalMs: 1000, now: () => now });
  try {
    const first = store.createProject('First'), second = store.createProject('Second');
    await synchronizeProjectKnowledge(store, first.id, root, { allowedRoot: dir });
    await synchronizeProjectKnowledge(store, second.id, root, { allowedRoot: dir });
    const initial = store.getKnowledgeSyncGeneration(first.id)!;
    assert.equal(refresh.status(first.id).enabled, false);
    await assert.rejects(refresh.enable(first.id, 'stale'), /CONFLICT/u);
    assert.equal((await refresh.enable(first.id, initial)).enabled, true);
    await refresh.tick(); assert.equal(store.getKnowledgeSyncGeneration(first.id), initial);
    const scanned = refresh.status(first.id);
    assert.equal(scanned.state, 'ready');
    assert.equal(scanned.lastSuccessfulScan, new Date(now).toISOString());
    assert.equal(scanned.nextAttempt, new Date(now + 1000).toISOString());
    assert.equal(refresh.status(second.id).lastSuccessfulScan, null);
    await refresh.close(); store.close(); store = new Store(db);
    refresh = new KnowledgeRefresh(store, { allowedRoot: async () => dir, intervalMs: 1000, now: () => now });
    assert.equal(refresh.status(first.id).enabled, true);
    assert.equal(refresh.status(first.id).state, 'pending', 'restart has no successful scan in this process');
    writeFileSync(join(root, 'a.md'), 'Updated statement.');
    await Promise.all([refresh.tick(), refresh.tick()]);
    assert.notEqual(store.getKnowledgeSyncGeneration(first.id), initial);
    assert.equal(store.getKnowledgeIndex(second.id)?.documentCount, 1);
    renameSync(root, join(dir, 'original')); mkdirSync(root); writeFileSync(join(root, 'a.md'), 'Replacement.');
    now += 1000; await refresh.tick();
    assert.equal(refresh.status(first.id).enabled, false, 'replacement revokes approval');
    assert.equal(store.searchKnowledgeDocuments(first.id, 'Updated')?.length, 1, 'replacement was not indexed');
    await synchronizeProjectKnowledge(store, first.id, root, { allowedRoot: dir });
    assert.equal(refresh.status(first.id).enabled, false, 'manual sync does not grant background access');
    await refresh.enable(first.id, store.getKnowledgeSyncGeneration(first.id)!);
    store.clearKnowledgeIndex(first.id);
    assert.equal(refresh.status(first.id).enabled, false);
    await refresh.tick(); assert.equal(store.getKnowledgeIndex(first.id)?.rootPath, null);
  } finally { await refresh.close(); store.close(); rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); }
});

test('refresh API requires owner authorization, consent and current generation; disable fences pending approval', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'echa-refresh-api-')), root = join(dir, 'workspace');
  mkdirSync(root); writeFileSync(join(root, 'a.md'), 'Original.');
  const previous = process.env.ECHA_WORKSPACE_ROOT; process.env.ECHA_WORKSPACE_ROOT = dir;
  const store = new Store(':memory:'), token = randomBytes(32).toString('hex'), api = createApi(store, token);
  const headers = { authorization: 'Bearer ' + token, 'content-type': 'application/json' };
  try {
    const project = store.createProject('Project'), other = store.createProject('Other');
    await synchronizeProjectKnowledge(store, project.id, root, { allowedRoot: dir });
    const path = `/v1/projects/${project.id}/knowledge/refresh`;
    const generation = store.getKnowledgeSyncGeneration(project.id)!;
    const post = (body: unknown, auth = true) => api.request(path, { method: 'POST', headers: auth ? headers : {}, body: JSON.stringify(body) });
    assert.equal((await api.request(path)).status, 401);
    assert.equal((await post({ expectedGeneration: generation, consent: true }, false)).status, 401);
    assert.equal((await post({ expectedGeneration: generation, consent: false })).status, 400);
    assert.equal((await post({ expectedGeneration: 'old', consent: true })).status, 409);
    assert.equal((await api.request(`/v1/projects/${other.id}/knowledge/refresh`, { headers, method: 'POST',
      body: JSON.stringify({ expectedGeneration: generation, consent: true }) })).status, 409);
    const response = await post({ expectedGeneration: generation, consent: true });
    assert.equal(response.status, 200); assert.match(response.headers.get('cache-control') ?? '', /no-store/u);
    assert.ok(Value.Check(knowledgeRefreshStatusSchema, await response.json()));
    const disabled = await api.request(path, { method: 'DELETE', headers });
    assert.equal(disabled.status, 200); assert.equal((await disabled.json() as { enabled: boolean }).enabled, false);
    const refresh = new KnowledgeRefresh(store, { allowedRoot: async () => dir });
    const pending = refresh.enable(project.id, generation);
    refresh.disable(project.id);
    await assert.rejects(pending, /CONFLICT/u);
    await refresh.close();
  } finally {
    await api.dispose(); store.close();
    if (previous === undefined) delete process.env.ECHA_WORKSPACE_ROOT; else process.env.ECHA_WORKSPACE_ROOT = previous;
    rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
  }
});

test('clear and disable reject an in-flight refresh publication', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'echa-refresh-fence-')), root = join(dir, 'workspace');
  mkdirSync(root); writeFileSync(join(root, 'a.md'), 'Original.');
  const store = new Store(':memory:'); const project = store.createProject('Project');
  await synchronizeProjectKnowledge(store, project.id, root, { allowedRoot: dir });
  let block = false, release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const refresh = new KnowledgeRefresh(store, { allowedRoot: async () => { if (block) await gate; return dir; } });
  try {
    const generation = store.getKnowledgeSyncGeneration(project.id)!;
    await refresh.enable(project.id, generation);
    writeFileSync(join(root, 'a.md'), 'Updated.');
    block = true; const pending = refresh.tick(); refresh.disable(project.id); release(); await pending;
    assert.equal(store.getKnowledgeSyncGeneration(project.id), generation);
    await refresh.enable(project.id, generation);
    block = false;
    const active = refresh.tick(); store.clearKnowledgeIndex(project.id); await active;
    assert.equal(store.getKnowledgeIndex(project.id)?.rootPath, null);
    assert.equal(refresh.status(project.id).enabled, false);
  } finally { await refresh.close(); store.close(); rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); }
});

test('approved refresh updates attribution for a touched file without changing its hash', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'echa-refresh-touch-')), root = join(dir, 'workspace');
  mkdirSync(root);
  const file = join(root, 'source.md');
  writeFileSync(file, 'Observable latency is 24 ms.');
  utimesSync(file, new Date('2024-01-01T00:00:00Z'), new Date('2024-01-01T00:00:00Z'));
  const store = new Store(':memory:'), project = store.createProject('Touch');
  let now = 0;
  const refresh = new KnowledgeRefresh(store, { allowedRoot: async () => dir, intervalMs: 1000, now: () => now });
  try {
    await synchronizeProjectKnowledge(store, project.id, root, { allowedRoot: dir });
    const before = store.searchKnowledgeDocuments(project.id, 'latency')![0]!;
    await refresh.enable(project.id, store.getKnowledgeSyncGeneration(project.id)!);
    await refresh.tick();
    const generation = store.getKnowledgeSyncGeneration(project.id);
    utimesSync(file, new Date('2025-01-01T00:00:00Z'), new Date('2025-01-01T00:00:00Z'));
    now += 1000;
    await refresh.tick();
    const after = store.searchKnowledgeDocuments(project.id, 'latency')![0]!;
    assert.equal(after.sha256, before.sha256);
    assert.equal(after.sourceId, before.sourceId);
    assert.equal(after.modifiedAt, '2025-01-01T00:00:00.000Z');
    assert.notEqual(store.getKnowledgeSyncGeneration(project.id), generation);
  } finally { await refresh.close(); store.close(); rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); }
});

test('the first successful scan publishes readiness once even when the index is unchanged', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'echa-refresh-ready-')), root = join(dir, 'workspace');
  mkdirSync(root); writeFileSync(join(root, 'a.md'), 'Unchanged.');
  const store = new Store(':memory:'), project = store.createProject('Ready'), other = store.createProject('Other');
  let now = 1000;
  const refresh = new KnowledgeRefresh(store, { allowedRoot: async () => dir, intervalMs: 1000, now: () => now });
  try {
    await synchronizeProjectKnowledge(store, project.id, root, { allowedRoot: dir });
    const generation = store.getKnowledgeSyncGeneration(project.id)!;
    await refresh.enable(project.id, generation);
    assert.equal(refresh.status(project.id).state, 'pending');
    await refresh.tick();
    assert.equal(refresh.status(project.id).state, 'ready');
    assert.equal(store.getKnowledgeSyncGeneration(project.id), generation);
    now += 1000; await refresh.tick();
    const events = store.events(project.id).filter(event => event.type === 'knowledge.refresh-ready');
    assert.equal(events.length, 1);
    assert.deepEqual(events[0]?.payload, {});
    assert.equal(store.events(other.id).filter(event => event.type === 'knowledge.refresh-ready').length, 0);
  } finally { await refresh.close(); store.close(); rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); }
});

test('knowledge refresh records scoped consent, retry, recovery and revocation without paths', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'echa-refresh-activity-')), root = join(dir, 'workspace');
  mkdirSync(root); writeFileSync(join(root, 'a.md'), 'Original.');
  const store = new Store(':memory:');
  const project = store.createProject('Refresh activity'), other = store.createProject('Other');
  let now = 1000, unavailable = false;
  const refresh = new KnowledgeRefresh(store, { intervalMs: 1000, now: () => now,
    allowedRoot: async () => { if (unavailable) throw new Error('PRIVATE_PATH'); return dir; } });
  try {
    await synchronizeProjectKnowledge(store, project.id, root, { allowedRoot: dir });
    await refresh.enable(project.id, store.getKnowledgeSyncGeneration(project.id)!);
    unavailable = true; await refresh.tick();
    now += 2000; await refresh.tick();
    unavailable = false; now += 4000; await refresh.tick();
    renameSync(root, join(dir, 'old')); mkdirSync(root);
    now += 1000; await refresh.tick();
    refresh.disable(project.id);
    const events = store.events(project.id).filter(event => event.type.startsWith('knowledge.refresh-'));
    assert.deepEqual(events.map(event => event.type), ['knowledge.refresh-enabled', 'knowledge.refresh-retrying',
      'knowledge.refresh-recovered', 'knowledge.refresh-root-revoked']);
    assert.ok(events.every(event => JSON.stringify(event.payload) === '{}'));
    assert.equal(store.events(other.id).filter(event => event.type.startsWith('knowledge.refresh-')).length, 0);
    await refresh.enable(project.id, store.getKnowledgeSyncGeneration(project.id)!);
    refresh.disable(project.id); refresh.disable(project.id);
    assert.equal(store.events(project.id).filter(event => event.type === 'knowledge.refresh-disabled').length, 1);
  } finally { await refresh.close(); store.close(); rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); }
});
