import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApi } from '../src/api.js';
import { Harness } from '../src/harness.js';
import { ModelRegistry } from '../src/models.js';
import { getBundledPlugin } from '../src/plugins.js';
import { Store } from '../src/storage.js';

test('catalog authenticates, checks workspace authorization, excludes bodies and honors project privacy and grants', async () => {
  const root = mkdtempSync(join(tmpdir(), 'echa-catalog-api-'));
  const projectRoot = join(root, 'project'), userRoot = join(root, 'user');
  const writeSkill = (base: string, name: string) => {
    const path = join(base, '.echa', 'skills', name);
    mkdirSync(path, { recursive: true });
    writeFileSync(join(path, 'SKILL.md'), `---\nname: ${name}\ndescription: Private description\nversion: 1.0.0\n---\nPRIVATE BODY`);
  };
  writeSkill(projectRoot, 'project-review'); writeSkill(userRoot, 'user-review');
  const store = new Store(':memory:');
  const project = store.createProject('Catalog'), other = store.createProject('Other');
  const plugin = getBundledPlugin('echa.sample.research-tools')!;
  store.installProjectPlugin(project.id, plugin);
  store.setProjectPluginStatus(project.id, plugin.id, 'enabled', ['skills.read']);
  const policy = store.getProjectPrivacyPolicy(project.id)!;
  store.setProjectPrivacyPolicy(project.id, policy.revision, 'local-only');
  const harness = new Harness(store, new ModelRegistry([]), root, undefined, undefined, undefined, undefined, undefined, undefined, userRoot);
  const token = 'catalog-test-token-at-least-32-characters';
  const app = createApi(store, token, undefined, undefined, harness);
  const request = (id: string, body: unknown, auth = true) => app.request(`/v1/projects/${id}/skills/catalog`, {
    method: 'POST', headers: { 'content-type': 'application/json', ...(auth ? { authorization: 'Bearer ' + token } : {}) }, body: JSON.stringify(body)
  });
  try {
    assert.equal((await request(project.id, {}, false)).status, 401);
    assert.equal((await request('missing', {})).status, 404);
    assert.equal((await request(project.id, { workspaceRoot: join(root, '..') })).status, 403);
    assert.equal((await request(project.id, { workspaceRoot: 3 })).status, 400);
    assert.equal((await request(project.id, { unexpected: true })).status, 400);
    const response = await request(project.id, { workspaceRoot: projectRoot });
    assert.equal(response.status, 200);
    assert.match(response.headers.get('cache-control') ?? '', /no-store/u);
    const json = await response.text();
    assert.doesNotMatch(json, /PRIVATE BODY|Private description|instructions|activationKeywords/u);
    assert.ok(!json.includes(root));
    const skills = JSON.parse(json).skills as Array<{ name: string; scope: string }>;
    assert.deepEqual(skills.map(item => [item.name, item.scope]), [['project-review', 'project'], ['research-brief', 'plugin'], ['user-review', 'user']]);
    const isolated = await (await request(other.id, {})).json() as { skills: Array<{ scope: string }> };
    assert.ok(isolated.skills.every(item => item.scope !== 'plugin' && item.scope !== 'user'));
    const current = store.getProjectPrivacyPolicy(project.id)!;
    store.setProjectPrivacyPolicy(project.id, current.revision, 'cloud-assisted');
    const cloud = await (await request(project.id, { workspaceRoot: projectRoot })).json() as { skills: Array<{ scope: string }> };
    assert.ok(cloud.skills.every(item => item.scope !== 'user'));
    store.setProjectPluginStatus(project.id, plugin.id, 'revoked');
    const revoked = await (await request(project.id, {})).json() as { skills: Array<{ scope: string }> };
    assert.deepEqual(revoked.skills, []);
  } finally { app.dispose(); store.close(); rmSync(root, { recursive: true, force: true }); }
});
