import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { Value } from 'typebox/value';
import { createApi } from '../src/api.js';
import { Harness } from '../src/harness.js';
import type { ModelRegistry } from '../src/models.js';
import { Store } from '../src/storage.js';
import { workspaceVerificationReceiptSchema } from '../src/workspace-verification-receipt.js';
import { captureWorkspaceDirectoryIdentity } from '../src/workspace-boundary.js';
import { loadNativeWorkspaceAddon } from '../src/native-workspace.js';
import { inspectWorkspaceVerificationFreshness } from '../src/workspace-verification-freshness.js';
import { captureWorkspaceSnapshot } from '../src/workspace-snapshot.js';

test('workspace verification receipt is authenticated, project scoped and historical', async () => {
  const root = mkdtempSync(join(tmpdir(), 'echa-receipt-api-')), store = new Store(':memory:');
  const token = randomBytes(32).toString('hex'), api = createApi(store, token);
  try {
    const content = 'export const answer = 42;\n';
    writeFileSync(join(root, 'answer.ts'), content);
    const identity = await captureWorkspaceDirectoryIdentity(root); assert.ok(identity);
    const project = store.createProject('Owner'), other = store.createProject('Other');
    const task = store.createTask(project.id, 'Inspect answer');
    assert.ok(store.claimTaskRunLease(project.id, task.id));
    store.setTaskWorkspaceIdentity(project.id, task.id, identity);
    const claims = [{ kind: 'workspace.readText' as const, path: 'answer.ts', sha256: createHash('sha256').update(content).digest('hex') }];
    store.setTaskWorkspaceCompletionEvidence(project.id, task.id, 'Inspected', claims);
    const running = store.getTask(project.id, task.id)!;
    store.transitionTask(project.id, task.id, running.revision, 'verifying');
    const headers = { authorization: `Bearer ${token}` };
    const path = (projectId: string, taskId: string) => `/v1/projects/${projectId}/tasks/${taskId}/workspace-verification-receipt`;
    assert.equal((await api.request(path(project.id, task.id), { headers })).status, 404);
    const harness = new Harness(store, {} as ModelRegistry, root);
    const completed = await harness.verify(project.id, task.id, 'Independent review', claims);
    assert.equal(completed.state, 'completed');
    assert.equal((await api.request(path(project.id, task.id))).status, 401);
    assert.equal((await api.request(path(other.id, task.id), { headers })).status, 404);
    assert.equal((await api.request(path(project.id, 'unknown'), { headers })).status, 404);
    const response = await api.request(path(project.id, task.id), { headers });
    assert.equal(response.status, 200); assert.equal(response.headers.get('cache-control'), 'private, no-store');
    const receipt = await response.json();
    assert.equal(Value.Check(workspaceVerificationReceiptSchema, receipt), true);
    assert.equal(receipt.completedRevision, completed.revision);
    assert.doesNotMatch(JSON.stringify(receipt), /answer\.ts|export const|Inspect answer/u);
    writeFileSync(join(root, 'answer.ts'), 'export const answer = 0;\n');
    assert.deepEqual(await (await api.request(path(project.id, task.id), { headers })).json(), receipt);
    const event = store.db.prepare("SELECT sequence,payload FROM events WHERE scope_id=? AND type='task.workspace-verification-attested'")
      .get(project.id) as { sequence: number; payload: string };
    const original = JSON.parse(event.payload) as Record<string, unknown>;
    const update = store.db.prepare('UPDATE events SET payload=? WHERE sequence=?');
    for (const changes of [{ claimsSha256: '0'.repeat(64) }, { evidenceIds: [randomUUID(), randomUUID()] },
      { completedRevision: completed.revision + 1 }]) {
      update.run(JSON.stringify({ ...original, ...changes }), event.sequence);
      assert.equal((await api.request(path(project.id, task.id), { headers })).status, 404, 'tampered receipt fails closed');
    }
    update.run(event.payload, event.sequence);
    assert.equal((await api.request(path(project.id, task.id), { headers })).status, 200);
    const journal = store.db.prepare("SELECT sequence,payload FROM events WHERE scope_id=? AND type='task.verification-recorded'")
      .get(project.id) as { sequence: number; payload: string };
    const legacy = JSON.parse(journal.payload) as Record<string, unknown>;
    assert.equal(typeof legacy.workspaceAttestationSha256, 'string');
    delete legacy.workspaceAttestationSha256;
    update.run(JSON.stringify(legacy), journal.sequence);
    assert.equal((await api.request(path(project.id, task.id), { headers })).status, 404, 'legacy unbound journal fails closed');
    update.run(journal.payload, journal.sequence);
    store.db.prepare("DELETE FROM events WHERE scope_id=? AND type='task.verification-recorded'").run(project.id);
    assert.equal((await api.request(path(project.id, task.id), { headers })).status, 404, 'unpaired receipt fails closed');
  } finally { await api.dispose(); store.close(); rmSync(root, { recursive: true, force: true, maxRetries: 5 }); }
});

const addon = loadNativeWorkspaceAddon();
test('current input comparison uses the retained authorized workspace and detects changed inputs', { skip: !addon }, async () => {
  const root = mkdtempSync(join(tmpdir(), 'echa-freshness-api-')), store = new Store(':memory:');
  const token = randomBytes(32).toString('hex'), headers = { authorization: `Bearer ${token}` };
  const harness = new Harness(store, {} as ModelRegistry, root, undefined, undefined, addon!);
  const api = createApi(store, token, undefined, undefined, harness);
  try {
    const original = 'export const answer = 42;\n';
    writeFileSync(join(root, 'answer.ts'), original);
    const identity = await captureWorkspaceDirectoryIdentity(root); assert.ok(identity);
    const project = store.createProject('Owner'), other = store.createProject('Other');
    const task = store.createTask(project.id, 'Inspect answer');
    assert.ok(store.claimTaskRunLease(project.id, task.id)); store.setTaskWorkspaceIdentity(project.id, task.id, identity);
    const claims = [{ kind: 'workspace.readText' as const, path: 'answer.ts', sha256: createHash('sha256').update(original).digest('hex') }];
    store.setTaskWorkspaceCompletionEvidence(project.id, task.id, 'Inspected', claims);
    store.transitionTask(project.id, task.id, store.getTask(project.id, task.id)!.revision, 'verifying');
    const completed = await harness.verify(project.id, task.id, 'Independent review', claims);
    assert.equal(completed.state, 'completed'); assert.equal(store.getTaskWorkspaceIdentity(project.id, task.id), undefined);
    const path = (id: string) => `/v1/projects/${id}/tasks/${task.id}/workspace-verification-freshness`;
    assert.equal((await api.request(path(project.id))).status, 401);
    assert.equal((await api.request(path(other.id), { headers })).status, 404);
    assert.equal((await api.request(path(project.id) + '?path=other', { headers })).status, 400);
    const read = async () => { const response = await api.request(path(project.id), { headers });
      assert.equal(response.status, 200); assert.equal(response.headers.get('cache-control'), 'private, no-store'); return response.json(); };
    const before = await read();
    assert.equal(before.source, 'matches'); assert.equal(before.tests, 'matches');
    const capability = addon!.openWorkspaceRoot(identity.path, identity.device, identity.inode);
    try {
      let scans = 0;
      const unstable = await inspectWorkspaceVerificationFreshness(store, project.id, task.id, identity, capability, addon!, new AbortController().signal,
        async (...args) => { const result = await captureWorkspaceSnapshot(...args); scans++; return scans === 3 ? { ...result, fingerprint: '0'.repeat(64) } : result; });
      assert.equal(unstable.source, 'incomplete'); assert.equal(unstable.tests, 'matches');
      const truncated = await inspectWorkspaceVerificationFreshness(store, project.id, task.id, identity, capability, addon!, new AbortController().signal,
        async (...args) => ({ ...await captureWorkspaceSnapshot(...args), truncated: true }));
      assert.equal(truncated.source, 'incomplete'); assert.equal(truncated.tests, 'incomplete');
      const aborted = new AbortController(); aborted.abort();
      await assert.rejects(inspectWorkspaceVerificationFreshness(store, project.id, task.id, identity, capability, addon!, aborted.signal));
    } finally { capability.close?.(); }
    writeFileSync(join(root, 'answer.ts'), 'export const answer = 0;\n');
    const after = await read(); assert.equal(after.source, 'changed'); assert.equal(after.tests, 'changed');
    assert.equal(after.completedRevision, completed.revision);
    assert.doesNotMatch(JSON.stringify(after), /answer\.ts|export const/u);
    const restricted = new Harness(store, {} as ModelRegistry, join(root, 'unrelated'), undefined, undefined, addon!);
    const restrictedApi = createApi(store, token, undefined, undefined, restricted);
    try { assert.equal((await restrictedApi.request(path(project.id), { headers })).status, 503); } finally { await restrictedApi.dispose(); }
  } finally { await api.dispose(); store.close(); rmSync(root, { recursive: true, force: true, maxRetries: 5 }); }
});
