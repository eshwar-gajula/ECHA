import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { Store } from '../src/storage.js';
import { registerWorkspacePatchTool, ToolRegistry } from '../src/tools.js';

test('a patch whose approval is revoked during preparation cannot dispatch', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'echa-revoked-patch-'));
  const store = new Store(':memory:');
  try {
    const original = 'original text';
    const replacement = 'replacement text';
    const sha = (value: string) => createHash('sha256').update(value).digest('hex');
    writeFileSync(join(directory, 'file.txt'), original);
    const project = store.createProject('Approval race');
    const task = store.createTask(project.id, 'Review one change');
    store.transitionTask(project.id, task.id, task.revision, 'running');
    const approvalId = store.grantApproval(project.id, task.id, 'workspace.write', new Date(Date.now() + 60_000).toISOString(),
      'file.txt', sha(original), sha(replacement));
    const check = (id: string, approval: string, details: { path: string; originalSha256: string; updatedSha256: string }) =>
      store.hasApprovalId(id, approval, 'workspace.write', details.path, details.originalSha256, details.updatedSha256);
    const registry = new ToolRegistry(store);
    registerWorkspacePatchTool(registry, directory, async (details, id) => {
      const allowed = check(id, details.approvalId, details);
      store.revokeApproval(project.id, task.id, 'workspace.write');
      return allowed;
    }, undefined, undefined, check);
    const grant = { projectId: project.id, scopes: ['workspace.write'], expiresAt: new Date(Date.now() + 60_000).toISOString() };
    await assert.rejects(registry.invoke(project.id, task.id, 'workspace.applyPatch', {
      path: 'file.txt', expectedSha256: sha(original), content: replacement, approvalId
    }, 'patch-once', grant, new AbortController().signal), /APPROVAL_REQUIRED/u);
    assert.equal(readFileSync(join(directory, 'file.txt'), 'utf8'), original);
    assert.equal(store.getToolEffect(task.id, 'patch-once'), undefined);
    assert.equal(store.events(project.id).filter(event => event.type === 'tool.outbox-dispatching').length, 0);
  } finally { store.close(); rmSync(directory, { recursive: true, force: true }); }
});

test('deferred dispatch rechecks grant expiry and task state before external work', async () => {
  const store = new Store(':memory:');
  try {
    const project = store.createProject('Dispatch fence');
    const task = store.createTask(project.id, 'Run a deferred effect');
    const running = store.transitionTask(project.id, task.id, task.revision, 'running');
    let externalCalls = 0;
    const registry = new ToolRegistry(store);
    registry.register({ id: 'fixture.deferred', scope: 'fixture.write', sideEffect: true, deferredDispatch: true,
      validate: (value: unknown): value is string => typeof value === 'string',
      run: async (_input, _signal, markDispatched) => {
        store.transitionTask(project.id, task.id, running.revision, 'cancelled');
        markDispatched();
        externalCalls++;
      } });
    const grant = { projectId: project.id, scopes: ['fixture.write'], expiresAt: new Date(Date.now() + 60_000).toISOString() };
    await assert.rejects(registry.invoke(project.id, task.id, 'fixture.deferred', 'value', 'once', grant, new AbortController().signal), /TASK_NOT_RUNNING/u);
    assert.equal(externalCalls, 0);
    assert.equal(store.getToolEffect(task.id, 'once'), undefined);
  } finally { store.close(); }
});

test('a grant expiring during deferred preparation cannot dispatch', async () => {
  const store = new Store(':memory:');
  try {
    const project = store.createProject('Grant expiry');
    const task = store.createTask(project.id, 'Run one deferred effect');
    store.transitionTask(project.id, task.id, task.revision, 'running');
    const grant = { projectId: project.id, scopes: ['fixture.write'], expiresAt: new Date(Date.now() + 60_000).toISOString() };
    const registry = new ToolRegistry(store);
    let dispatched = false;
    registry.register({ id: 'fixture.expiry', scope: 'fixture.write', sideEffect: true, deferredDispatch: true,
      validate: (value: unknown): value is string => typeof value === 'string',
      run: async (_input, _signal, markDispatched) => {
        grant.expiresAt = new Date(0).toISOString();
        markDispatched();
        dispatched = true;
      } });
    await assert.rejects(registry.invoke(project.id, task.id, 'fixture.expiry', 'value', 'once', grant, new AbortController().signal), /TOOL_NOT_AUTHORIZED/u);
    assert.equal(dispatched, false);
    assert.equal(store.getToolEffect(task.id, 'once'), undefined);
  } finally { store.close(); }
});
