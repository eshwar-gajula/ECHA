import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createApi } from '../src/api.js';
import { Harness } from '../src/harness.js';
import { ModelRegistry } from '../src/models.js';
import { loadNativeWorkspaceAddon } from '../src/native-workspace.js';
import { Store } from '../src/storage.js';
import { captureWorkspaceDirectoryIdentity } from '../src/workspace-boundary.js';

const addon = loadNativeWorkspaceAddon();
test('developer workspace hides credential-shaped paths and rejects direct reads', { skip: !addon }, async () => {
  const root = mkdtempSync(join(tmpdir(), 'echa-browser-private-path-'));
  const store = new Store(':memory:');
  const previous = process.env.ECHA_WORKSPACE_ROOT;
  const token = randomBytes(32).toString('hex');
  const registry = new ModelRegistry([]);
  const app = createApi(store, token, registry, undefined, new Harness(store, registry, root, undefined, undefined, addon!));
  try {
    process.env.ECHA_WORKSPACE_ROOT = root;
    const secretName = 'ghp_' + 'a'.repeat(32) + '.ts';
    writeFileSync(join(root, 'safe.ts'), 'export const marker = 1;');
    writeFileSync(join(root, secretName), 'export const marker = 2;');
    const project = store.createProject('Browser');
    const task = store.createTask(project.id, 'Inspect source');
    store.transitionTask(project.id, task.id, task.revision, 'running');
    const identity = await captureWorkspaceDirectoryIdentity(root); assert.ok(identity);
    store.setTaskWorkspaceIdentity(project.id, task.id, identity);
    const headers = { authorization: `Bearer ${token}` };
    const base = `/v1/projects/${project.id}/tasks/${task.id}/workspace`;
    const listing = await app.request(base + '/files', { headers });
    assert.equal(listing.status, 200);
    const listed = await listing.text();
    assert.match(listed, /safe\.ts/u); assert.ok(!listed.includes(secretName));
    const search = await app.request(base + '/search?q=marker', { headers });
    assert.equal(search.status, 200);
    const matches = await search.text();
    assert.match(matches, /safe\.ts/u); assert.ok(!matches.includes(secretName));
    const read = await app.request(base + '/file?path=' + encodeURIComponent(secretName), { headers });
    assert.equal(read.status, 403);
  } finally {
    await app.dispose(); store.close(); rmSync(root, { recursive: true, force: true });
    if (previous === undefined) delete process.env.ECHA_WORKSPACE_ROOT; else process.env.ECHA_WORKSPACE_ROOT = previous;
  }
});
