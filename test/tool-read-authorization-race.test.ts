import assert from 'node:assert/strict';
import test from 'node:test';
import { Store } from '../src/storage.js';
import { ToolRegistry } from '../src/tools.js';

for (const change of ['task', 'expiry', 'scope', 'project', 'abort'] as const) {
  test(`read-only tool rechecks ${change} after asynchronous authorization`, async () => {
    const store = new Store(':memory:');
    try {
      const project = store.createProject('Authorization race');
      const task = store.createTask(project.id, 'Read workspace');
      const running = store.transitionTask(project.id, task.id, task.revision, 'running');
      const grant = { projectId: project.id, scopes: ['workspace.read'], expiresAt: new Date(Date.now() + 60_000).toISOString() };
      const controller = new AbortController();
      const registry = new ToolRegistry(store);
      let executed = false;
      registry.register({ id: 'fixture.read', scope: 'workspace.read', sideEffect: false,
        validate: (value: unknown): value is string => typeof value === 'string',
        authorize: async () => {
          await Promise.resolve();
          if (change === 'task') store.transitionTask(project.id, task.id, running.revision, 'cancelled');
          if (change === 'expiry') grant.expiresAt = new Date(0).toISOString();
          if (change === 'scope') grant.scopes = [];
          if (change === 'project') grant.projectId = 'other-project';
          if (change === 'abort') controller.abort(new Error('CANCELLED_BY_USER'));
          return true;
        }, run: async () => { executed = true; return 'private result'; } });
      await assert.rejects(registry.invoke(project.id, task.id, 'fixture.read', 'file', 'read-once', grant, controller.signal),
        change === 'task' ? /TASK_NOT_RUNNING/u : change === 'abort' ? /CANCELLED_BY_USER/u : /TOOL_NOT_AUTHORIZED/u);
      assert.equal(executed, false);
      assert.equal(store.getToolEffect(task.id, 'read-once'), undefined);
    } finally { store.close(); }
  });
}
