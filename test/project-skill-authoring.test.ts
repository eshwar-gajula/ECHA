import assert from 'node:assert/strict';
import test from 'node:test';
import { createHash } from 'node:crypto';
import { linkSync, mkdtempSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApi } from '../src/api.js';
import { Harness } from '../src/harness.js';
import { ModelRegistry } from '../src/models.js';
import { loadNativeWorkspaceAddon } from '../src/native-workspace.js';
import { Store } from '../src/storage.js';
import { ProjectSkillAuthoring, workspaceSkillFingerprint } from '../src/project-skill-authoring.js';
import { setProjectPermissions } from '../src/project-permissions.js';
import { captureWorkspaceDirectoryIdentity } from '../src/workspace-boundary.js';
import { Value } from 'typebox/value';
import { skillSourceResponseSchema, skillWriteResponseSchema } from '../src/skill-api-contracts.js';

const addon = process.platform === 'win32' ? loadNativeWorkspaceAddon() : undefined;
const source = (body: string) => `---\nname: review\ndescription: Review source files\nversion: 1.0.0\n---\n${body}`;
const hash = (text: string) => createHash('sha256').update(text).digest('hex');

test('skill creation and saving enforce project write policy after asynchronous binding', { skip: !addon }, async () => {
  const root = mkdtempSync(join(tmpdir(), 'echa-skill-policy-'));
  const workspace = join(root, 'workspace'), skill = join(workspace, '.echa', 'skills', 'review', 'SKILL.md');
  mkdirSync(join(workspace, '.echa', 'skills', 'review'), { recursive: true });
  writeFileSync(skill, source('Original'));
  const store = new Store(':memory:');
  const project = store.createProject('Restricted');
  store.syncKnowledgeDocuments(project.id, workspace, [], null);
  const harness = new Harness(store, new ModelRegistry([]), root, undefined, undefined, addon);
  const authoring = new ProjectSkillAuthoring(store, harness);
  const signal = new AbortController().signal;
  try {
    const identity = await captureWorkspaceDirectoryIdentity(workspace); assert.ok(identity);
    const fingerprint = workspaceSkillFingerprint(identity);
    const originalOpen = harness.openNativeWorkspaceAccess.bind(harness);
    harness.openNativeWorkspaceAccess = async (...args) => {
      const access = await originalOpen(...args);
      setProjectPermissions(store.db, project.id, { workspaceWrites: 'disabled', terminal: 'enabled', revision: 0 });
      return access;
    };
    await assert.rejects(authoring.create(project.id, 'new-skill', source('New').replace('name: review', 'name: new-skill'), fingerprint, signal), /PROJECT_PERMISSION_DENIED/u);
    setProjectPermissions(store.db, project.id, { workspaceWrites: 'approval-required', terminal: 'enabled', revision: 1 });
    harness.openNativeWorkspaceAccess = async (...args) => {
      const access = await originalOpen(...args);
      setProjectPermissions(store.db, project.id, { workspaceWrites: 'disabled', terminal: 'enabled', revision: 2 });
      return access;
    };
    await assert.rejects(authoring.save(project.id, 'review', hash(source('Original')), source('Updated'), fingerprint, signal), /PROJECT_PERMISSION_DENIED/u);
    assert.equal(readFileSync(skill, 'utf8'), source('Original'));
  } finally { store.close(); rmSync(root, { recursive: true, force: true }); }
});

test('native project skill authoring requires bound workspace, revision and valid content', { skip: !addon }, async () => {
  const root = mkdtempSync(join(tmpdir(), 'echa-skill-author-'));
  const workspace = join(root, 'project'), skill = join(workspace, '.echa', 'skills', 'review', 'SKILL.md');
  mkdirSync(join(workspace, '.echa', 'skills', 'review'), { recursive: true });
  writeFileSync(skill, source('Original instructions'));
  const store = new Store(':memory:');
  const project = store.createProject('Bound'), other = store.createProject('Unbound');
  store.syncKnowledgeDocuments(project.id, workspace, [], null);
  const models = new ModelRegistry([]), harness = new Harness(store, models, root, undefined, undefined, addon);
  const token = 'skill-author-test-token-0123456789012345', app = createApi(store, token, models, undefined, harness);
  const path = `/v1/projects/${project.id}/skills/review/source`;
  const headers = { authorization: 'Bearer ' + token, 'content-type': 'application/json' };
  const put = (body: unknown) => app.request(path, { method: 'PUT', headers, body: JSON.stringify(body) });
  try {
    assert.equal((await app.request(path)).status, 401);
    assert.equal((await app.request(`/v1/projects/${other.id}/skills/review/source`, { headers })).status, 409);
    const response = await app.request(path, { headers });
    assert.equal(response.status, 200);
    assert.match(response.headers.get('cache-control') ?? '', /no-store/u);
    const initial = await response.json() as { content: string; sha256: string; workspaceFingerprint: string; workspaceRoot: string };
    assert.equal(Value.Check(skillSourceResponseSchema, initial), true);
    assert.equal(initial.sha256, hash(initial.content));
    assert.match(initial.workspaceFingerprint, /^[a-f0-9]{64}$/);
    const expected = { expectedSha256: initial.sha256, expectedWorkspaceFingerprint: initial.workspaceFingerprint };
    assert.equal((await put({ expectedSha256: initial.sha256, content: source('Updated instructions') })).status, 400);
    assert.equal((await put({ ...expected, content: source('Updated instructions'), extra: true })).status, 400);
    assert.equal((await put({ ...expected, content: 'invalid frontmatter' })).status, 400);
    const alternate = join(root, 'alternate'), alternateFile = join(alternate, '.echa', 'skills', 'review', 'SKILL.md');
    mkdirSync(join(alternate, '.echa', 'skills', 'review'), { recursive: true });
    writeFileSync(alternateFile, initial.content);
    store.syncKnowledgeDocuments(project.id, alternate, [], store.getKnowledgeSyncGeneration(project.id) ?? null);
    const conflict = await put({ ...expected, content: source('Updated instructions') });
    assert.equal(conflict.status, 409);
    assert.deepEqual(await conflict.json(), { error: 'SKILL_WORKSPACE_CONFLICT' });
    assert.equal(readFileSync(alternateFile, 'utf8'), initial.content);
    store.syncKnowledgeDocuments(project.id, workspace, [], store.getKnowledgeSyncGeneration(project.id) ?? null);
    const saved = await put({ ...expected, content: source('Updated instructions') });
    assert.equal(saved.status, 200);
    assert.equal(Value.Check(skillWriteResponseSchema, await saved.json()), true);
    assert.equal(readFileSync(skill, 'utf8'), source('Updated instructions'));
    assert.equal((await put({ ...expected, content: source('Stale edit') })).status, 409);
    assert.equal(readFileSync(skill, 'utf8'), source('Updated instructions'));
    const outside = join(root, 'outside');
    mkdirSync(outside);
    writeFileSync(join(outside, 'SKILL.md'), source('Outside instructions'));
    symlinkSync(outside, join(workspace, '.echa', 'skills', 'linked'), 'junction');
    assert.equal((await app.request(`/v1/projects/${project.id}/skills/linked/source`, { headers })).status, 403);
    assert.equal(readFileSync(join(outside, 'SKILL.md'), 'utf8'), source('Outside instructions'));
    const hardlink = join(root, 'hardlink.md');
    linkSync(skill, hardlink);
    assert.equal((await app.request(path, { headers })).status, 403);
    assert.equal((await put({ ...expected, expectedSha256: hash(source('Updated instructions')), content: source('Unsafe edit') })).status, 403);
    assert.equal(readFileSync(hardlink, 'utf8'), source('Updated instructions'));
  } finally { app.dispose(); store.close(); rmSync(root, { recursive: true, force: true }); }
});
