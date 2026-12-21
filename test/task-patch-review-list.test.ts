import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import test from 'node:test';
import { Value } from 'typebox/value';
import { createApi } from '../src/api.js';
import { Store } from '../src/storage.js';
import { taskPatchReviewPage, workspacePatchOpenApiPaths } from '../src/workspace-patch-contracts.js';

test('task patch reviews remain discoverable beyond the project inbox cap with scoped cursor pagination', async () => {
  const store = new Store(':memory:'), token = randomBytes(32).toString('hex');
  const app = createApi(store, token), headers = { authorization: `Bearer ${token}` };
  try {
    const project = store.createProject('Task review'), other = store.createProject('Other');
    const task = store.createTask(project.id, 'Many changes'), otherTask = store.createTask(other.id, 'Other changes');
    store.transitionTask(project.id, task.id, 0, 'running');
    store.transitionTask(other.id, otherTask.id, 0, 'running');
    const expiry = new Date(Date.now() + 60_000).toISOString();
    const ids = Array.from({ length: 107 }, (_, i) => store.createPatchProposal(project.id, task.id, `src/file${i}.ts`, 'private old body', 'private new body', expiry).id);
    const foreign = store.createPatchProposal(other.id, otherTask.id, 'foreign.ts', 'a', 'b', expiry);
    store.rejectPatchProposal(project.id, ids[0]!);
    store.setPatchProposalState(project.id, ids[1]!, 'pending', 'approved');
    store.claimPatchOperation(project.id, ids[1]!, 'approved', 'applying');
    const base = `/v1/projects/${project.id}/tasks/${task.id}/patch-proposals`;
    assert.equal((await app.request(base)).status, 401);
    assert.equal((await app.request(base.replace(project.id, other.id), { headers })).status, 404);
    assert.equal((await app.request(`${base}?cursor=${foreign.id}`, { headers })).status, 400);
    for (const query of ['?limit=0', '?limit=51', '?limit=2&limit=3', '?cursor=', '?unknown=1']) {
      assert.equal((await app.request(base + query, { headers })).status, 400, query);
    }
    const seen = new Set<string>();
    let cursor: string | null = null;
    do {
      const response = await app.request(`${base}?limit=31${cursor ? `&cursor=${cursor}` : ''}`, { headers });
      assert.equal(response.status, 200);
      assert.equal(response.headers.get('cache-control'), 'no-store');
      const page = await response.json() as { items: Array<{ id: string; state: string }>; nextCursor: string | null };
      assert.ok(Value.Check(taskPatchReviewPage, page));
      assert.equal(JSON.stringify(page).includes('private old body'), false);
      for (const item of page.items) { assert.equal(seen.has(item.id), false); seen.add(item.id); }
      cursor = page.nextCursor;
    } while (cursor);
    assert.equal(seen.size, 106);
    assert.equal(seen.has(ids[0]!), false);
    assert.equal(seen.has(ids[1]!), true);
    assert.equal(seen.has(foreign.id), false);
    assert.equal(store.hasUnresolvedWorkspacePatches(project.id, task.id), true);
    assert.ok(workspacePatchOpenApiPaths['/v1/projects/{projectId}/tasks/{taskId}/patch-proposals'].get);
  } finally { app.dispose(); store.close(); }
});
