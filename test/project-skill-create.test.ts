import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ProjectSkillAuthoring, workspaceSkillFingerprint } from '../src/project-skill-authoring.js';
import { Harness } from '../src/harness.js';
import { ModelRegistry } from '../src/models.js';
import { loadNativeWorkspaceAddon } from '../src/native-workspace.js';
import { Store } from '../src/storage.js';

const addon = process.platform === 'win32' ? loadNativeWorkspaceAddon() : undefined;
const source = (name: string, body = 'Review the code carefully.') => `---\nname: ${name}\ndescription: Review code\nversion: 1.0.0\n---\n${body}`;

test('project skill creation is bound, validated and exclusive with safe directory provisioning', { skip: !addon }, async () => {
  const root = mkdtempSync(join(tmpdir(), 'echa-skill-create-service-'));
  const workspace = join(root, 'project');
  mkdirSync(join(workspace, '.echa', 'skills', 'review'), { recursive: true });
  const store = new Store(':memory:');
  const project = store.createProject('Bound'), other = store.createProject('Unbound');
  store.syncKnowledgeDocuments(project.id, workspace, [], null);
  const harness = new Harness(store, new ModelRegistry([]), root, undefined, undefined, addon);
  const service = new ProjectSkillAuthoring(store, harness);
  const signal = new AbortController().signal;
  try {
    const reviewed = await service.workspaceFingerprint(project.id, signal);
    const fingerprint = reviewed.fingerprint;
    assert.match(fingerprint, /^[a-f0-9]{64}$/u);
    assert.equal(reviewed.workspaceRoot, (await harness.authorizeSkillWorkspace(workspace))?.path);
    assert.notEqual(workspaceSkillFingerprint({ path: reviewed.workspaceRoot, device: '1', inode: '2' }),
      workspaceSkillFingerprint({ path: reviewed.workspaceRoot, device: '1', inode: '3' }));
    await assert.rejects(service.workspaceFingerprint(other.id, signal), /SKILL_WORKSPACE_NOT_BOUND/);
    await assert.rejects(service.create(other.id, 'review', source('review'), fingerprint, signal), /SKILL_WORKSPACE_NOT_BOUND/);
    await assert.rejects(service.create(project.id, 'review', source('different'), fingerprint, signal), /INVALID_SKILL_CONTENT/);
    await assert.rejects(service.create(project.id, 'review', source('review', 'api_key=secret-value'), fingerprint, signal), /INVALID_SKILL_CONTENT/);
    await assert.rejects(service.create(project.id, '../escape', source('../escape'), fingerprint, signal), /INVALID_SKILL_CONTENT/);
    await assert.rejects(service.create(project.id, 'review', source('review'), 'bad', signal), /INVALID_SKILL_WORKSPACE_FINGERPRINT/);
    await assert.rejects(service.create(project.id, 'review', source('review'), '0'.repeat(64), signal), /SKILL_WORKSPACE_CONFLICT/);
    const replacementWorkspace = join(root, 'replacement');
    mkdirSync(join(replacementWorkspace, '.echa', 'skills', 'review'), { recursive: true });
    store.syncKnowledgeDocuments(project.id, replacementWorkspace, [], store.getKnowledgeSyncGeneration(project.id) ?? null);
    await assert.rejects(service.create(project.id, 'review', source('review'), fingerprint, signal), /SKILL_WORKSPACE_CONFLICT/);
    store.syncKnowledgeDocuments(project.id, workspace, [], store.getKnowledgeSyncGeneration(project.id) ?? null);
    assert.equal((await service.workspaceFingerprint(project.id, signal)).fingerprint, fingerprint);
    const cancelled = new AbortController(); cancelled.abort(new Error('cancelled'));
    await assert.rejects(service.create(project.id, 'review', source('review'), fingerprint, cancelled.signal), /cancelled/);
    const result = await service.create(project.id, 'review', source('review'), fingerprint, signal);
    assert.equal(result.sha256, createHash('sha256').update(source('review')).digest('hex'));
    const file = join(workspace, '.echa', 'skills', 'review', 'SKILL.md');
    assert.equal(readFileSync(file, 'utf8'), source('review'));
    await assert.rejects(service.create(project.id, 'review', source('review', 'Overwrite'), fingerprint, signal), /PRECONDITION/);
    await service.create(project.id, 'missing', source('missing'), fingerprint, signal);
    assert.equal(readFileSync(join(workspace, '.echa', 'skills', 'missing', 'SKILL.md'), 'utf8'), source('missing'));
    assert.equal(readFileSync(file, 'utf8'), source('review'));
    const outside = join(root, 'outside'); mkdirSync(outside);
    symlinkSync(outside, join(workspace, '.echa', 'skills', 'linked'), 'junction');
    await assert.rejects(service.create(project.id, 'linked', source('linked'), fingerprint, signal), /REPARSE/);
    writeFileSync(join(outside, 'marker.txt'), 'unchanged');
  } finally { store.close(); rmSync(root, { recursive: true, force: true }); }
});
