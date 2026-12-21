import assert from 'node:assert/strict';
import { arch, platform, totalmem } from 'node:os';
import { mkdtemp, rm, rename, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { describeLocalExecutionHost } from '../src/execution-host.js';
import { captureWorkspaceDirectoryIdentity } from '../src/workspace-boundary.js';
import { Store } from '../src/storage.js';

test('execution host reports actual local resources and the authorized working directory', async () => {
  const root = await mkdtemp(join(tmpdir(), 'echa-execution-host-'));
  try {
    const identity = await captureWorkspaceDirectoryIdentity(root);
    assert.ok(identity);
    const info = await describeLocalExecutionHost(identity, new AbortController().signal);
    assert.equal(info.location, 'local');
    assert.equal(info.workingDirectory, identity.path);
    assert.equal(info.os, platform());
    assert.equal(info.architecture, arch());
    assert.equal(info.memoryTotalBytes, totalmem());
    assert.ok(info.logicalParallelism >= 1 && info.memoryFreeBytes >= 0 && info.memoryFreeBytes <= info.memoryTotalBytes);
    assert.deepEqual(info.permissions, { workspaceRead: true, fileChanges: 'review-required', terminal: 'explicit-approval' });
    const aborted = new AbortController(); aborted.abort();
    await assert.rejects(describeLocalExecutionHost(identity, aborted.signal));
    await rename(root, root + '-original');
    await mkdir(root);
    await assert.rejects(describeLocalExecutionHost(identity, new AbortController().signal), /WORKSPACE_ROOT_CHANGED/u);
  } finally {
    await rm(root, { recursive: true, force: true });
    await rm(root + '-original', { recursive: true, force: true });
  }
});

test('workspace binding journals execution policy without exposing directory or identity', async () => {
  const root = await mkdtemp(join(tmpdir(), 'echa-execution-journal-'));
  const dbPath = join(root, 'journal.sqlite');
  let store = new Store(dbPath);
  try {
    const project = store.createProject('Local execution');
    const task = store.createTask(project.id, 'Inspect files');
    const running = store.transitionTask(project.id, task.id, task.revision, 'running');
    const identity = await captureWorkspaceDirectoryIdentity(root);
    assert.ok(identity);
    store.setTaskWorkspaceIdentity(project.id, running.id, identity, { engine: 'native', privacy: 'local-only' });
    store.close();
    store = new Store(dbPath);
    const events = store.events(project.id, 0).filter(event => event.type === 'task.execution-bound');
    assert.equal(events.length, 1);
    assert.deepEqual(events[0]!.payload, {
      taskId: task.id, location: 'local', os: process.platform, architecture: process.arch, engine: 'native', privacy: 'local-only'
    });
    assert.ok(!JSON.stringify(events).includes(root));
    assert.deepEqual({ ...store.getTaskWorkspaceIdentity(project.id, task.id) }, identity);
    assert.throws(() => store.setTaskWorkspaceIdentity(project.id, task.id, { ...identity, inode: '999999999999' },
      { engine: 'native', privacy: 'local-only' }), /TASK_WORKSPACE_IDENTITY_MISMATCH/u);
    assert.deepEqual({ ...store.getTaskWorkspaceIdentity(project.id, task.id) }, identity);
    assert.equal(store.events(project.id, 0).filter(event => event.type === 'task.execution-bound').length, 1);
  } finally { store.close(); await rm(root, { recursive: true, force: true }); }
});
