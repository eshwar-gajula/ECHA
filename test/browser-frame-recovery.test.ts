import assert from 'node:assert/strict';
import { test } from 'node:test';
import { LocalBrowserTask } from '../src/browser-task.js';
import { Store } from '../src/storage.js';

test('child-frame snapshots recover from partial attachment without accepting malformed or stale handles', async () => {
  const store = new Store(':memory:');
  try {
    const project = store.createProject('Partial frame snapshot');
    const task = store.createTask(project.id, 'Inspect the current frame');
    const origin = 'http://127.0.0.1:8080';
    let calls = 0;
    let partial = true;
    const browserTask = new LocalBrowserTask(process.execPath, store, project.id, task.id, `${origin}/`);
    const client = {
      supportsCommand: (method: string) => ['Page.getFrameTree', 'Page.createIsolatedWorld', 'Runtime.evaluate'].includes(method),
      supportsEvent: () => true,
      send: async (method: string): Promise<Record<string, unknown>> => {
        assert.equal(method, 'Page.getFrameTree');
        calls++;
        const frame = { id: 'child', parentId: 'root', loaderId: partial ? '' : 'child-loader',
          url: `${origin}/child`, securityOrigin: origin };
        if (calls === 1) partial = false;
        return { frameTree: { frame: { id: 'root', loaderId: 'root-loader', url: `${origin}/`, securityOrigin: origin },
          childFrames: [{ frame }] } };
      }
    };
    Object.assign(browserTask as unknown as { browser: unknown; page: unknown }, {
      browser: { client }, page: { targetId: 'target', sessionId: 'session', close() {} }
    });
    const listed = await browserTask.listSameOriginChildFrames(new AbortController().signal);
    assert.equal(calls, 2, 'the partial attachment snapshot is discarded');
    assert.equal(listed.frames.length, 1);
    partial = true;
    await assert.rejects(browserTask.readSameOriginChildFrame(listed.frames[0]!.frameHandle,
      listed.frames[0]!.documentHandle, new AbortController().signal), /BROWSER_CHILD_FRAME_STALE/u);
    const before = calls;
    await assert.rejects(browserTask.listSameOriginChildFrames(new AbortController().signal), /BROWSER_CHILD_FRAME_TREE_INVALID/u);
    assert.equal(calls - before, 6, 'persistent malformed trees are rejected after a bounded number of reads');
  } finally { store.close(); }
});

test('child-frame snapshot retry respects cancellation during backoff', async () => {
  const store = new Store(':memory:');
  try {
    const project = store.createProject('Cancel partial frame snapshot');
    const task = store.createTask(project.id, 'Cancel frame listing');
    const browserTask = new LocalBrowserTask(process.execPath, store, project.id, task.id, 'http://127.0.0.1:8080/');
    const controller = new AbortController();
    let calls = 0;
    const client = { supportsCommand: () => true, supportsEvent: () => true,
      send: async () => {
        calls++;
        queueMicrotask(() => controller.abort());
        return { frameTree: {} };
      } };
    Object.assign(browserTask as unknown as { browser: unknown; page: unknown }, {
      browser: { client }, page: { targetId: 'target', sessionId: 'session', close() {} }
    });
    await assert.rejects(browserTask.listSameOriginChildFrames(controller.signal), /BROWSER_CHILD_FRAME_CANCELLED/u);
    assert.equal(calls, 1);
    assert.deepEqual(store.events(project.id).filter(event => event.type === 'browser.child-frames-listed').map(event => event.payload),
      [{ taskId: task.id, outcome: 'cancelled' }]);
  } finally { store.close(); }
});
