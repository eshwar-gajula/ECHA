import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { test } from 'node:test';
import { createApi } from '../src/api.js';
import { Store } from '../src/storage.js';
import { testEvidence } from '../src/workspace-evidence.js';
import { isolatedTestFingerprint, selectIsolatedNodeTests, type IsolatedTestResult } from '../src/workspace-isolated-tests.js';

test('test evidence binds selection to snapshot and never treats partial or failed runs as complete', () => {
  const snapshot = 'a'.repeat(64);
  const files = { 'a.test.ts': '', 'b.test.ts': '' };
  const base: IsolatedTestResult = { exitCode: 0, timedOut: false, files: 2, tests: 2, sourceFingerprint: snapshot,
    snapshotFingerprint: snapshot, scope: 'all', selectedPaths: [], complete: true, truncated: false, output: 'ok', durationMs: 10 };
  const full = testEvidence('task', base);
  assert.equal(full.complete, true);
  assert.equal(full.snapshotFingerprint, snapshot);
  const selection = selectIsolatedNodeTests(files, ['a.test.ts']);
  const selected = testEvidence('task', { ...base, scope: 'selected', selectedPaths: selection.paths, tests: 1,
    sourceFingerprint: isolatedTestFingerprint(snapshot, selection), complete: false });
  assert.equal(selected.success, true);
  assert.equal(selected.complete, false);
  assert.equal(selected.snapshotFingerprint, snapshot);
  assert.notEqual(selected.sourceFingerprint, full.sourceFingerprint);
  assert.notEqual(selected.resultFingerprint, full.resultFingerprint);
  for (const change of [{ exitCode: 1 }, { timedOut: true }, { truncated: true }, { complete: false }]) {
    assert.equal(testEvidence('task', { ...base, ...change }).complete, false);
  }
  assert.equal(testEvidence('task', { ...base, scope: 'selected', selectedPaths: ['a.test.ts'] }).complete, false);
  assert.notEqual(testEvidence('task', { ...base, scope: 'selected', selectedPaths: ['b.test.ts'] }).resultFingerprint,
    testEvidence('task', { ...base, scope: 'selected', selectedPaths: ['a.test.ts'] }).resultFingerprint);
});

test('workspace test endpoint rejects malformed selections before runner access', async () => {
  const store = new Store(':memory:');
  const token = randomBytes(32).toString('hex');
  const api = createApi(store, token);
  try {
    const project = store.createProject('Selection validation');
    const task = store.createTask(project.id, 'Test selection');
    const url = '/v1/projects/' + project.id + '/tasks/' + task.id + '/workspace/test';
    const headers = { authorization: 'Bearer ' + token };
    const invalid = ['?path=../a.test.ts', '?path=*.test.ts', '?path=',
      '?path=a.test.ts&path=a.test.ts', '?path=a.ts', '?environment=native&path=a.test.ts',
      '?unknown=1', '?' + Array.from({ length: 17 }, (_, i) => 'path=' + i + '.test.ts').join('&')];
    assert.equal((await api.request(url + invalid[0], { method: 'POST' })).status, 401);
    for (const query of invalid) {
      const response = await api.request(url + query, { method: 'POST', headers });
      assert.equal(response.status, 400, query);
    }
    assert.deepEqual(store.workspaceEvidence(project.id, task.id), []);
  } finally { api.dispose(); store.close(); }
});
