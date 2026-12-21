import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { test } from 'node:test';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { Harness } from '../src/harness.js';
import { ModelRegistry } from '../src/models.js';
import { Store } from '../src/storage.js';
import { createApi } from '../src/api.js';
import { loadNativeWorkspaceAddon } from '../src/native-workspace.js';

const token = 'workspace-scope-test-token-long-enough-123456';
const nativeWorkspaceAddon = loadNativeWorkspaceAddon();

function toolCall(name: string, args: Record<string, unknown>): object {
  return { type: 'function', function: { name, arguments: JSON.stringify(args) } };
}

test('authenticated nested workspace runs bind tools and verification to its canonical directory', async () => {
  const temporaryRoot = mkdtempSync(join(tmpdir(), 'echa-nested-workspace-'));
  const authorizedRoot = join(temporaryRoot, 'authorized');
  const selectedWorkspace = join(authorizedRoot, 'workspaces', 'project-one');
  const siblingWorkspace = join(authorizedRoot, 'workspaces', 'project-two');
  mkdirSync(selectedWorkspace, { recursive: true });
  mkdirSync(siblingWorkspace, { recursive: true });
  const selectedText = 'selected project file content';
  writeFileSync(join(selectedWorkspace, 'README.md'), selectedText, 'utf8');
  writeFileSync(join(siblingWorkspace, 'README.md'), 'sibling secret must not be read', 'utf8');
  const previousWorkspaceRoot = process.env.ECHA_WORKSPACE_ROOT;
  process.env.ECHA_WORKSPACE_ROOT = authorizedRoot;
  const store = new Store(':memory:');
  let modelCall = 0;
  const capturedBodies: Array<{ messages?: unknown }> = [];
  const calls = [
    toolCall('workspace_listFiles', { path: '.', limit: 100 }),
    toolCall('workspace_readText', { path: 'README.md' }),
    toolCall('task_recordCompletion', { evidence: 'The selected project README was inspected.' })
  ];
  const models = new ModelRegistry([{ id: 'local', kind: 'local', baseUrl: 'http://127.0.0.1:11411/v1' }],
    (async (input: string | URL | Request, init?: RequestInit) => {
      if (String(input).endsWith('/models')) return Response.json({ data: [{ id: 'workspace-test-model', capabilities: ['chat', 'tools'] }] });
      const body = JSON.parse(String(init?.body ?? 'null')) as { messages?: unknown };
      capturedBodies.push(body);
      const tool = calls[modelCall++];
      return Response.json({ choices: [{ message: { tool_calls: tool ? [tool] : [] } }] });
    }) as typeof fetch);
  const project = store.createProject('Nested workspace');
  const task = store.createTask(project.id, 'Inspect the selected project README.');
  const harness = new Harness(store, models, authorizedRoot, undefined, undefined, nativeWorkspaceAddon);
  const app = createApi(store, token, models, undefined, harness);
  const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
  try {
    const response = await app.request(`/v1/projects/${project.id}/tasks/run-next`, {
      method: 'POST', headers,
      body: JSON.stringify({ privacy: 'local-only', workspaceRoot: selectedWorkspace })
    });
    assert.equal(response.status, 200);
    const result = await response.json() as { id: string; state: string; evidence?: string };
    assert.equal(result.id, task.id);
    assert.equal(result.state, 'verifying');
    assert.equal(modelCall, 3);
    const transcript = JSON.stringify(capturedBodies);
    assert.match(transcript, /README\.md/);
    assert.match(transcript, /selected project file content/);
    assert.doesNotMatch(transcript, /sibling secret must not be read/);
    const sha256 = createHash('sha256').update(selectedText).digest('hex');
    assert.match(result.evidence ?? '', new RegExp(`workspace\\.readText README\\.md sha256=${sha256}`));

    const verification = await app.request(`/v1/projects/${project.id}/tasks/${task.id}/verify`, {
      method: 'POST', headers,
      body: JSON.stringify({ evidence: 'README hash rechecked', claims: [{ kind: 'workspace.readText', path: 'README.md', sha256 }] })
    });
    assert.equal(verification.status, 200);
    assert.equal((await verification.json() as { state: string }).state, 'completed');
  } finally {
    app.dispose();
    store.close();
    if (previousWorkspaceRoot === undefined) delete process.env.ECHA_WORKSPACE_ROOT;
    else process.env.ECHA_WORKSPACE_ROOT = previousWorkspaceRoot;
    rmSync(temporaryRoot, { recursive: true, force: true });
  }
});

test('nested workspace tools reject a traversal into an authorized sibling project', async () => {
  const temporaryRoot = mkdtempSync(join(tmpdir(), 'echa-nested-escape-'));
  const authorizedRoot = join(temporaryRoot, 'authorized');
  const selectedWorkspace = join(authorizedRoot, 'workspaces', 'project-one');
  const siblingWorkspace = join(authorizedRoot, 'workspaces', 'project-two');
  mkdirSync(selectedWorkspace, { recursive: true });
  mkdirSync(siblingWorkspace, { recursive: true });
  writeFileSync(join(siblingWorkspace, 'SECRET.txt'), 'do not disclose', 'utf8');
  const nonDirectoryWorkspace = join(authorizedRoot, 'not-a-workspace.txt');
  writeFileSync(nonDirectoryWorkspace, 'a file cannot be used as a workspace root', 'utf8');
  const previousWorkspaceRoot = process.env.ECHA_WORKSPACE_ROOT;
  process.env.ECHA_WORKSPACE_ROOT = authorizedRoot;
  const store = new Store(':memory:');
  let modelCall = 0;
  const models = new ModelRegistry([{ id: 'local', kind: 'local', baseUrl: 'http://127.0.0.1:11411/v1' }],
    (async (input: string | URL | Request) => {
      if (String(input).endsWith('/models')) return Response.json({ data: [{ id: 'workspace-test-model', capabilities: ['chat', 'tools'] }] });
      modelCall++;
      return Response.json({ choices: [{ message: { tool_calls: [toolCall('workspace_readText', { path: '../project-two/SECRET.txt' })] } }] });
    }) as typeof fetch);
  const project = store.createProject('Traversal guard');
  const task = store.createTask(project.id, 'Read the selected workspace.');
  const app = createApi(store, token, models, undefined, new Harness(store, models, authorizedRoot, undefined, undefined, nativeWorkspaceAddon));
  try {
    const invalidWorkspace = await app.request(`/v1/projects/${project.id}/tasks/run-next`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ privacy: 'local-only', workspaceRoot: nonDirectoryWorkspace })
    });
    assert.equal(invalidWorkspace.status, 400);
    assert.equal(store.getTask(project.id, task.id)?.state, 'queued');
    const response = await app.request(`/v1/projects/${project.id}/tasks/run-next`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ privacy: 'local-only', workspaceRoot: selectedWorkspace })
    });
    assert.equal(response.status, 200);
    assert.equal(modelCall, 1);
    assert.equal((await response.json() as { state: string }).state, 'failed');
    assert.equal(store.getTask(project.id, task.id)?.state, 'failed');
    assert.doesNotMatch(store.getTask(project.id, task.id)?.evidence ?? '', /do not disclose/);
  } finally {
    app.dispose();
    store.close();
    if (previousWorkspaceRoot === undefined) delete process.env.ECHA_WORKSPACE_ROOT;
    else process.env.ECHA_WORKSPACE_ROOT = previousWorkspaceRoot;
    rmSync(temporaryRoot, { recursive: true, force: true });
  }
});

test('a workspace directory replaced after API validation cannot leak its replacement contents', async () => {
  const temporaryRoot = mkdtempSync(join(tmpdir(), 'echa-workspace-replacement-'));
  const authorizedRoot = join(temporaryRoot, 'authorized');
  const selectedWorkspace = join(authorizedRoot, 'workspaces', 'project-one');
  mkdirSync(selectedWorkspace, { recursive: true });
  const movedWorkspace = `${selectedWorkspace}-original`;
  const replacementSecret = 'replacement-root-secret-must-not-reach-the-model';
  const previousWorkspaceRoot = process.env.ECHA_WORKSPACE_ROOT;
  process.env.ECHA_WORKSPACE_ROOT = authorizedRoot;
  const store = new Store(':memory:');
  let chatRequest = 0;
  const capturedBodies: Array<{ messages?: unknown }> = [];
  const models = new ModelRegistry([{ id: 'local', kind: 'local', baseUrl: 'http://127.0.0.1:11411/v1' }],
    (async (input: string | URL | Request, init?: RequestInit) => {
      if (String(input).endsWith('/models')) return Response.json({ data: [{ id: 'workspace-test-model', capabilities: ['chat', 'tools'] }] });
      capturedBodies.push(JSON.parse(String(init?.body ?? 'null')) as { messages?: unknown });
      if (chatRequest++ === 0) {
        renameSync(selectedWorkspace, movedWorkspace);
        mkdirSync(selectedWorkspace);
        writeFileSync(join(selectedWorkspace, 'README.md'), replacementSecret, 'utf8');
        return Response.json({ choices: [{ message: { tool_calls: [toolCall('workspace_readText', { path: 'README.md' })] } }] });
      }
      return Response.json({ choices: [{ message: { tool_calls: [toolCall('task_recordCompletion', { evidence: 'The selected workspace was inspected.' })] } }] });
    }) as typeof fetch);
  const project = store.createProject('Workspace identity guard');
  const task = store.createTask(project.id, 'Read the authorized project secret file.');
  const app = createApi(store, token, models, undefined, new Harness(store, models, authorizedRoot, undefined, undefined, nativeWorkspaceAddon));
  try {
    const response = await app.request(`/v1/projects/${project.id}/tasks/run-next`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ privacy: 'local-only', workspaceRoot: selectedWorkspace })
    });
    assert.equal(response.status, 200);
    assert.equal(chatRequest, 1, 'root identity change must fail before requesting the next model step');
    assert.equal((await response.json() as { state: string }).state, 'failed');
    const effect = store.getToolEffect(task.id, `${task.id}:workspace.readText:0:0`);
    assert.equal(effect?.state, 'failed');
    assert.doesNotMatch(effect?.result ?? '', /replacement-root-secret-must-not-reach-the-model/);
    assert.doesNotMatch(JSON.stringify(capturedBodies), /replacement-root-secret-must-not-reach-the-model/);
  } finally {
    app.dispose();
    store.close();
    if (previousWorkspaceRoot === undefined) delete process.env.ECHA_WORKSPACE_ROOT;
    else process.env.ECHA_WORKSPACE_ROOT = previousWorkspaceRoot;
    rmSync(temporaryRoot, { recursive: true, force: true });
  }
});

test('independent workspace verification survives an ECHA process restart', async () => {
  const temporaryRoot = mkdtempSync(join(tmpdir(), 'echa-workspace-restart-'));
  const authorizedRoot = join(temporaryRoot, 'authorized');
  const selectedWorkspace = join(authorizedRoot, 'project-one');
  const databasePath = join(temporaryRoot, 'state.sqlite');
  mkdirSync(selectedWorkspace, { recursive: true });
  const selectedText = 'durably scoped project content';
  writeFileSync(join(selectedWorkspace, 'README.md'), selectedText, 'utf8');
  const previousWorkspaceRoot = process.env.ECHA_WORKSPACE_ROOT;
  process.env.ECHA_WORKSPACE_ROOT = authorizedRoot;
  let store: Store | undefined = new Store(databasePath);
  let modelCall = 0;
  const calls = [
    toolCall('workspace_readText', { path: 'README.md' }),
    toolCall('task_recordCompletion', { evidence: 'The selected README was checked.' })
  ];
  const models = new ModelRegistry([{ id: 'local', kind: 'local', baseUrl: 'http://127.0.0.1:11411/v1' }],
    (async (input: string | URL | Request) => {
      if (String(input).endsWith('/models')) return Response.json({ data: [{ id: 'workspace-restart-model', capabilities: ['chat', 'tools'] }] });
      const tool = calls[modelCall++];
      return Response.json({ choices: [{ message: { tool_calls: tool ? [tool] : [] } }] });
    }) as typeof fetch);
  try {
    const project = store.createProject('Workspace restart');
    const task = store.createTask(project.id, 'Inspect the scoped README and report completion.');
    const firstHarness = new Harness(store, models, authorizedRoot, undefined, undefined, nativeWorkspaceAddon);
    const firstRun = await firstHarness.runNext(project.id, { privacy: 'local-only', workspaceRoot: selectedWorkspace }, () => {});
    assert.equal(firstRun?.state, 'verifying');
    const claim = { kind: 'workspace.readText' as const, path: 'README.md', sha256: createHash('sha256').update(selectedText).digest('hex') };

    store.close();
    store = new Store(databasePath);
    const restartedHarness = new Harness(store, models, authorizedRoot, undefined, undefined, nativeWorkspaceAddon);
    const rejected = await restartedHarness.verify(project.id, task.id, 'The supplied file claim is stale.', [
      { ...claim, sha256: '0'.repeat(64) }
    ]);
    assert.equal(rejected.state, 'blocked');
    const verified = await restartedHarness.verify(project.id, task.id, 'The unchanged README hash matches after restart.', [claim]);
    assert.equal(verified.state, 'completed');
    assert.equal(store.getTaskWorkspaceIdentity(project.id, task.id), undefined);
  } finally {
    store?.close();
    if (previousWorkspaceRoot === undefined) delete process.env.ECHA_WORKSPACE_ROOT;
    else process.env.ECHA_WORKSPACE_ROOT = previousWorkspaceRoot;
    rmSync(temporaryRoot, { recursive: true, force: true });
  }
});
