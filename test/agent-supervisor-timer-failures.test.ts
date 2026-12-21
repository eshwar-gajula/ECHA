import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AgentSupervisorRuns } from '../src/agent-supervisor-runs.js';
import type { Harness, RunOptions } from '../src/harness.js';
import { Store } from '../src/storage.js';

for (const failure of ['heartbeat', 'deadline'] as const) {
  test(`supervisor ${failure} storage failure aborts execution without escaping timer callback`, async () => {
    const store = new Store(':memory:');
    const project = store.createProject('Supervisor timer');
    const parent = store.createTask(project.id, 'Coordinate work');
    store.createAgentAssignment(project.id, parent.id, { specialist: 'research', objective: 'Inspect', acceptance: 'Report evidence' }, 'child');
    let signal: AbortSignal | undefined;
    const harness = { cancel: () => false, runNext: async (_projectId: string, options: RunOptions) => {
      signal = options.signal;
      await new Promise<void>(resolve => options.signal?.addEventListener('abort', () => resolve(), { once: true }));
      return undefined;
    } } as unknown as Harness;
    const manager = new AgentSupervisorRuns(store, harness);
    const realInterval = globalThis.setInterval, realTimeout = globalThis.setTimeout;
    let heartbeat: (() => void) | undefined, deadline: (() => void) | undefined;
    // Capture callbacks while retaining real timer handles for normal cleanup.
    globalThis.setInterval = ((callback: () => void, ms?: number) => {
      if (ms === 10_000) heartbeat = callback;
      return realInterval(callback, ms);
    }) as typeof setInterval;
    globalThis.setTimeout = ((callback: () => void, ms?: number) => {
      if (typeof ms === 'number' && ms > 60_000) deadline = callback;
      return realTimeout(callback, ms);
    }) as typeof setTimeout;
    const renew = store.renewAgentSupervisorRunLease.bind(store), expire = store.expireAgentSupervisorRun.bind(store);
    try {
      store.renewAgentSupervisorRunLease = () => { throw new Error('private database detail'); };
      store.expireAgentSupervisorRun = () => { throw new Error('private database detail'); };
      manager.start(project.id, parent.id, 'run');
      assert.ok(signal); assert.ok(heartbeat); assert.ok(deadline);
      assert.doesNotThrow(() => (failure === 'heartbeat' ? heartbeat! : deadline!)());
      assert.equal(signal.aborted, true);
      assert.match(String(signal.reason), failure === 'heartbeat' ? /LEASE_LOST/u : /DEADLINE_EXCEEDED/u);
      await new Promise<void>(resolve => setImmediate(resolve));
    } finally {
      globalThis.setInterval = realInterval; globalThis.setTimeout = realTimeout;
      store.renewAgentSupervisorRunLease = renew; store.expireAgentSupervisorRun = expire;
      manager.dispose(); store.close();
    }
  });
}
