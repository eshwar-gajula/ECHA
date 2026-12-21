import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createApi } from '../src/api.js';
import { Harness } from '../src/harness.js';
import { ModelRegistry } from '../src/models.js';
import { loadNativeWorkspaceAddon } from '../src/native-workspace.js';
import { Store } from '../src/storage.js';

const addon = process.platform === 'win32' ? loadNativeWorkspaceAddon() : undefined;
const token = 'skill-create-api-test-token-000000000000000000';
const content = '---\nname: review\ndescription: Review code\nversion: 1.0.0\n---\nReview the code carefully.';
test('skill creation API binds reviewed workspace and refuses overwrite and foreign projects', { skip: !addon }, async () => {
  const root = mkdtempSync(join(tmpdir(), 'echa-skill-api-'));
  const workspace = join(root, 'workspace'), alternate = join(root, 'alternate');
  for (const path of [workspace, alternate]) mkdirSync(join(path, '.echa', 'skills', 'review'), { recursive: true });
  const store = new Store(':memory:');
  const project = store.createProject('Bound'), other = store.createProject('Unbound');
  store.syncKnowledgeDocuments(project.id, workspace, [], null);
  const harness = new Harness(store, new ModelRegistry([]), root, undefined, undefined, addon);
  const app = createApi(store, token, undefined, undefined, harness);
  const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
  const base = `/v1/projects/${project.id}/skills`;
  const preview = (id: string) => app.request(`/v1/projects/${id}/skills/authoring-workspace`, { headers });
  const create = (fingerprint: string, id = project.id) => app.request(`/v1/projects/${id}/skills/review/source`, {
    method: 'POST', headers, body: JSON.stringify({ content, expectedWorkspaceFingerprint: fingerprint })
  });
  try {
    assert.equal((await app.request(`${base}/authoring-workspace`)).status, 401);
    assert.equal((await preview(other.id)).status, 409);
    const response = await preview(project.id);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'private, no-store');
    const reviewed = await response.json() as { workspaceRoot: string; fingerprint: string };
    assert.equal(reviewed.workspaceRoot, realpathSync.native(workspace));
    assert.match(reviewed.fingerprint, /^[a-f0-9]{64}$/);
    assert.equal((await app.request(`${base}/review/source`, { method: 'POST', headers, body: JSON.stringify({ content }) })).status, 400);
    assert.equal((await create(reviewed.fingerprint, other.id)).status, 409);
    store.syncKnowledgeDocuments(project.id, alternate, [], store.getKnowledgeSyncGeneration(project.id) ?? null);
    const conflict = await create(reviewed.fingerprint);
    assert.equal(conflict.status, 409);
    assert.deepEqual(await conflict.json(), { error: 'SKILL_WORKSPACE_CONFLICT' });
    const current = await (await preview(project.id)).json() as { fingerprint: string };
    assert.equal((await create(current.fingerprint)).status, 201);
    assert.equal((await create(current.fingerprint)).status, 409);
    assert.equal(readFileSync(join(alternate, '.echa', 'skills', 'review', 'SKILL.md'), 'utf8'), content);
  } finally { app.dispose(); store.close(); rmSync(root, { recursive: true, force: true }); }
});
