import { DATABASE_SCHEMA_VERSION } from '../src/schema-version.js';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { Store } from '../src/storage.js';
import { registerWorkspaceListTool, registerWorkspacePatchTool, registerWorkspaceReadTool, registerWorkspaceSearchTool, ToolRegistry } from '../src/tools.js';
import { createHash } from 'node:crypto';

test('workspace text reads preserve UTF-8 BOM bytes and reject invalid or binary input', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'echa-text-encoding-'));
  const store = new Store(':memory:');
  try {
    const bytes = Buffer.from([0xef, 0xbb, 0xbf, 0x41]);
    writeFileSync(join(directory, 'bom.txt'), bytes);
    writeFileSync(join(directory, 'invalid.txt'), Buffer.from([0xc3, 0x28]));
    writeFileSync(join(directory, 'binary.txt'), Buffer.from([65, 0, 66]));
    const project = store.createProject('Encoding');
    const task = store.createTask(project.id, 'Read text');
    store.transitionTask(project.id, task.id, 0, 'running');
    const registry = new ToolRegistry(store);
    registerWorkspaceReadTool(registry, directory);
    const grant = { projectId: project.id, scopes: ['workspace.read'], expiresAt: new Date(Date.now() + 60_000).toISOString() };
    const read = (path: string) => registry.invoke(project.id, task.id, 'workspace.readText', { path }, path, grant, new AbortController().signal);
    const result = await read('bom.txt') as { text: string; sha256: string };
    assert.deepEqual(Buffer.from(result.text, 'utf8'), bytes);
    assert.equal(result.sha256, createHash('sha256').update(bytes).digest('hex'));
    await assert.rejects(read('invalid.txt'), /FILE_NOT_UTF8/);
    await assert.rejects(read('binary.txt'), /BINARY_FILE/);
  } finally { store.close(); rmSync(directory, { recursive: true, force: true }); }
});

test('tool gateway requires scoped grant, validates input and records decisions', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'echa-tools-'));
  const store = new Store(':memory:');
  try {
    writeFileSync(join(directory, 'readme.txt'), 'hello');
    const project = store.createProject('Project');
    const task = store.createTask(project.id, 'Read file');
    store.transitionTask(project.id, task.id, 0, 'running');
    const registry = new ToolRegistry(store);
    registerWorkspaceReadTool(registry, directory);
    const signal = new AbortController().signal;
    const grant = { projectId: project.id, scopes: ['workspace.read'], expiresAt: new Date(Date.now() + 60_000).toISOString() };
    await assert.rejects(registry.invoke(project.id, task.id, 'workspace.readText', { path: 'readme.txt' }, 'a', undefined, signal), /TOOL_NOT_AUTHORIZED/);
    await assert.rejects(registry.invoke(project.id, task.id, 'workspace.readText', { wrong: true }, 'a', grant, signal), /INVALID_TOOL_INPUT/);
    await assert.rejects(registry.invoke(project.id, task.id, 'missing', {}, 'a', grant, signal), /UNKNOWN_TOOL/);
    const result = await registry.invoke(project.id, task.id, 'workspace.readText', { path: 'readme.txt' }, 'a', grant, signal) as { text: string };
    assert.equal(result.text, 'hello');
    assert.equal((await registry.invoke(project.id, task.id, 'workspace.readText', { path: 'readme.txt' }, 'a', grant, signal) as { text: string }).text, 'hello');
    assert.equal(store.events(project.id).filter(event => event.type === 'tool.claimed').length, 1);
    assert.equal(store.events(project.id).filter(event => event.type === 'tool.policy').length, 4);
  } finally { store.close(); rmSync(directory, { recursive: true, force: true }); }
});

test('side-effect intent and tool journal are atomic, dispatch has one winner, and success is idempotent', async () => {
  const store = new Store(':memory:');
  try {
    const project = store.createProject('Outbox dispatch');
    const task = store.createTask(project.id, 'Deliver one scoped effect');
    store.transitionTask(project.id, task.id, 0, 'running');
    const tools = new ToolRegistry(store);
    let dispatches = 0;
    tools.register({
      id: 'fixture.outboxDelivery', scope: 'fixture.deliver', sideEffect: true,
      validate: (value: unknown): value is { value: string } => Boolean(value && typeof value === 'object' &&
        !Array.isArray(value) && typeof (value as { value?: unknown }).value === 'string'),
      run: async ({ value }: { value: string }) => { dispatches++; return { deliveredValue: value }; }
    });
    const input = { value: 'authorized fixture payload' };
    const grant = { projectId: project.id, scopes: ['fixture.deliver'], expiresAt: new Date(Date.now() + 60_000).toISOString() };
    const first = await tools.invoke(project.id, task.id, 'fixture.outboxDelivery', input, 'delivery-once', grant,
      new AbortController().signal) as { deliveredValue: string };
    assert.deepEqual(first, { deliveredValue: input.value });
    const effect = store.getToolEffect(task.id, 'delivery-once');
    assert.ok(effect);
    assert.equal(store.getToolEffectOutbox(effect.id)?.state, 'delivered');
    assert.equal(store.getToolEffectOutbox(effect.id)?.deliveryAttempts, 1);
    const replay = await tools.invoke(project.id, task.id, 'fixture.outboxDelivery', input, 'delivery-once', grant,
      new AbortController().signal) as { deliveredValue: string };
    assert.deepEqual(replay, first);
    assert.equal(dispatches, 1);
    const eventTypes = store.recentEvents(project.id, 100)?.map(event => event.type);
    assert.ok(eventTypes?.includes('tool.outbox-enqueued'));
    assert.ok(eventTypes?.includes('tool.outbox-dispatching'));
    assert.equal(store.getToolEffectOutbox(effect.id)?.deliveryAttempts, 1);
    assert.equal(JSON.stringify(store.getToolEffectOutbox(effect.id)).includes(input.value), false);
  } finally { store.close(); }
});

test('a cancelled deferred tool before dispatch removes its intent and permits the same safe retry', async () => {
  const store = new Store(':memory:');
  try {
    const project = store.createProject('Deferred dispatch');
    const task = store.createTask(project.id, 'Inspect before sending one effect');
    store.transitionTask(project.id, task.id, 0, 'running');
    const tools = new ToolRegistry(store);
    let started!: () => void;
    const running = new Promise<void>(resolve => { started = resolve; });
    let calls = 0;
    let dispatches = 0;
    tools.register({
      id: 'fixture.deferredDelivery', scope: 'fixture.deliver', sideEffect: true, deferredDispatch: true,
      validate: (value: unknown): value is { value: string } => Boolean(value && typeof value === 'object' &&
        !Array.isArray(value) && typeof (value as { value?: unknown }).value === 'string'),
      run: async (_input: { value: string }, signal: AbortSignal, markDispatched: () => void) => {
        calls++;
        if (calls === 1) {
          started();
          await new Promise<void>(resolve => signal.addEventListener('abort', () => resolve(), { once: true }));
          signal.throwIfAborted();
        }
        markDispatched();
        dispatches++;
        return { delivered: true };
      }
    });
    const input = { value: 'approved-once' };
    const key = 'deferred-idempotency';
    const grant = { projectId: project.id, scopes: ['fixture.deliver'], expiresAt: new Date(Date.now() + 60_000).toISOString() };
    const controller = new AbortController();
    const cancelled = tools.invoke(project.id, task.id, 'fixture.deferredDelivery', input, key, grant, controller.signal);
    await running;
    controller.abort();
    await assert.rejects(cancelled, /abort/i);

    assert.equal(store.getToolEffect(task.id, key), undefined, 'a pre-dispatch cancellation removes the retry key and pending outbox row');
    assert.equal(store.events(project.id).filter(event => event.type === 'tool.uncertain').length, 0);
    assert.equal(store.events(project.id).filter(event => event.type === 'tool.outbox-dispatching').length, 0);
    assert.equal(store.events(project.id).filter(event => event.type === 'tool.finished' && event.payload.notDispatched === true).length, 1);

    assert.deepEqual(await tools.invoke(project.id, task.id, 'fixture.deferredDelivery', input, key, grant,
      new AbortController().signal), { delivered: true });
    const effect = store.getToolEffect(task.id, key);
    assert.ok(effect);
    assert.equal(effect.state, 'succeeded');
    assert.equal(store.getToolEffectOutbox(effect.id)?.state, 'delivered');
    assert.equal(store.getToolEffectOutbox(effect.id)?.deliveryAttempts, 1);
    assert.equal(calls, 2);
    assert.equal(dispatches, 1);
  } finally { store.close(); }
});

test('a competing storage claim that completes after the initial lookup returns its recorded result', async () => {
  const store = new Store(':memory:');
  try {
    const project = store.createProject('Concurrent idempotency');
    const task = store.createTask(project.id, 'Share one idempotency key');
    store.transitionTask(project.id, task.id, 0, 'running');
    const tools = new ToolRegistry(store);
    let dispatches = 0;
    tools.register({
      id: 'fixture.concurrentDelivery', scope: 'fixture.deliver', sideEffect: true,
      validate: (value: unknown): value is { value: string } => Boolean(value && typeof value === 'object' &&
        !Array.isArray(value) && typeof (value as { value?: unknown }).value === 'string'),
      run: async ({ value }: { value: string }) => { dispatches++; return { deliveredValue: value }; }
    });
    const input = { value: 'single durable result' };
    const key = 'concurrent-delivery';
    const hash = createHash('sha256').update(JSON.stringify(input)).digest('hex');
    const grant = { projectId: project.id, scopes: ['fixture.deliver'], expiresAt: new Date(Date.now() + 60_000).toISOString() };
    const originalRecord = store.recordToolDecision.bind(store);
    let interleaved = false;
    store.recordToolDecision = ((...args: Parameters<Store['recordToolDecision']>) => {
      originalRecord(...args);
      if (!interleaved && args[2] === 'fixture.concurrentDelivery' && args[3] === 'allowed') {
        interleaved = true;
        // Model another process committing between this caller's precheck and
        // claim: the persistent compare/claim boundary is synchronous in this process.
        const other = store.claimToolEffect(project.id, task.id, 'fixture.concurrentDelivery', hash, key, true);
        const owner = 'other-process-dispatch';
        assert.ok(store.claimToolEffectOutboxDispatch(other.id, owner));
        store.finishToolEffect(other.id, 'succeeded', JSON.stringify({ deliveredValue: input.value }), owner);
      }
    }) as Store['recordToolDecision'];

    const result = await tools.invoke(project.id, task.id, 'fixture.concurrentDelivery', input, key, grant,
      new AbortController().signal);
    assert.deepEqual(result, { deliveredValue: input.value });
    assert.equal(dispatches, 0);
    const effect = store.getToolEffect(task.id, key);
    assert.equal(effect?.state, 'succeeded');
    assert.equal(store.getToolEffectOutbox(effect!.id)?.state, 'delivered');
    assert.equal(store.getToolEffectOutbox(effect!.id)?.deliveryAttempts, 1);
  } finally { store.close(); }
});

test('outbox enqueue rolls back the effect and event together and only one caller can claim dispatch', () => {
  const store = new Store(':memory:');
  try {
    const project = store.createProject('Outbox atomicity');
    const task = store.createTask(project.id, 'Persist one side effect');
    store.db.exec(`CREATE TRIGGER reject_outbox BEFORE INSERT ON tool_effect_outbox
      BEGIN SELECT RAISE(ABORT,'outbox unavailable'); END`);
    assert.throws(() => store.claimToolEffect(project.id, task.id, 'fixture.action', 'hash', 'atomic-key'));
    assert.equal(Number((store.db.prepare('SELECT count(*) AS count FROM tool_effects').get() as { count: number }).count), 0);
    assert.equal(store.recentEvents(project.id, 100)?.filter(event => event.type === 'tool.claimed' || event.type === 'tool.outbox-enqueued').length, 0);
    store.db.exec('DROP TRIGGER reject_outbox');

    const first = store.claimToolEffect(project.id, task.id, 'fixture.action', 'hash', 'atomic-key');
    const duplicate = store.claimToolEffect(project.id, task.id, 'fixture.action', 'hash', 'atomic-key');
    assert.equal(duplicate.id, first.id);
    assert.equal(store.claimToolEffectOutboxDispatch(first.id, 'dispatch-owner-1')?.deliveryAttempts, 1);
    assert.equal(store.claimToolEffectOutboxDispatch(first.id, 'dispatch-owner-2'), undefined);
    assert.equal(store.getToolEffectOutbox(first.id)?.dispatchOwner, 'dispatch-owner-1');
  } finally { store.close(); }
});

test('schema 47 migration preserves old effects without replaying or fabricating outbox intents', () => {
  const directory = mkdtempSync(join(tmpdir(), 'echa-tool-outbox-migration-'));
  const path = join(directory, 'state.db');
  let store = new Store(path);
  try {
    const project = store.createProject('Outbox migration');
    const task = store.createTask(project.id, 'Keep an older effect untouched');
    const effect = store.claimToolEffect(project.id, task.id, 'fixture.action', 'hash', 'old-effect');
    store.db.exec('DROP TRIGGER IF EXISTS memory_semantic_invalidate; DROP TRIGGER IF EXISTS memory_semantic_conversation_privacy; DROP TRIGGER IF EXISTS memory_semantic_message_delete; DROP TABLE IF EXISTS memory_semantic_vectors; DROP INDEX IF EXISTS memories_project_id_unique; DROP INDEX tool_effect_outbox_state; DROP TABLE tool_effect_outbox; DROP INDEX IF EXISTS project_artifacts_project_created; DROP TABLE IF EXISTS project_artifacts; PRAGMA user_version=47');
    store.close();
    store = new Store(path);
    assert.equal(Number((store.db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version), DATABASE_SCHEMA_VERSION);
    assert.equal(store.getToolEffect(task.id, 'old-effect')?.state, 'pending');
    assert.equal(store.getToolEffectOutbox(effect.id), undefined);
    assert.deepEqual(store.db.prepare('PRAGMA foreign_key_check').all(), []);
  } finally { store.close(); rmSync(directory, { recursive: true, force: true }); }
});

test('workspace read rejects path escape and expired grant', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'echa-boundary-'));
  const outside = mkdtempSync(join(tmpdir(), 'echa-outside-'));
  const store = new Store(':memory:');
  try {
    writeFileSync(join(outside, 'private.txt'), 'private');
    symlinkSync(join(outside, 'private.txt'), join(directory, 'link.txt'));
    const project = store.createProject('Project');
    const task = store.createTask(project.id, 'Read file');
    store.transitionTask(project.id, task.id, 0, 'running');
    const registry = new ToolRegistry(store);
    registerWorkspaceReadTool(registry, directory);
    const grant = { projectId: project.id, scopes: ['workspace.read'], expiresAt: new Date(Date.now() + 60_000).toISOString() };
    const signal = new AbortController().signal;
    await assert.rejects(registry.invoke(project.id, task.id, 'workspace.readText', { path: 'link.txt' }, 'link', grant, signal), /PATH_OUTSIDE_WORKSPACE/);
    await assert.rejects(registry.invoke(project.id, task.id, 'workspace.readText', { path: '..\\private.txt' }, 'escape', grant, signal));
    await assert.rejects(registry.invoke(project.id, task.id, 'workspace.readText', { path: 'link.txt' }, 'expired',
      { ...grant, expiresAt: new Date(Date.now() - 1000).toISOString() }, signal), /TOOL_NOT_AUTHORIZED/);
    assert.equal(store.getToolEffect(task.id, 'link')?.state, 'failed');
  } finally { store.close(); rmSync(directory, { recursive: true, force: true }); rmSync(outside, { recursive: true, force: true }); }
});

test('workspace list and search are bounded, skip sensitive trees and reject escaping paths', async () => {
  const root = mkdtempSync(join(tmpdir(), 'echa-workspace-search-'));
  const store = new Store(':memory:');
  try {
    writeFileSync(join(root, 'README.md'), 'needle value\n');
    mkdirSync(join(root, '.data'));
    writeFileSync(join(root, '.data', 'private.txt'), 'needle secret\n');
    const project = store.createProject('search'); const task = store.createTask(project.id, 'inspect');
    store.transitionTask(project.id, task.id, 0, 'running');
    const tools = new ToolRegistry(store); registerWorkspaceListTool(tools, root); registerWorkspaceSearchTool(tools, root);
    const grant = { projectId: project.id, scopes: ['workspace.read'], expiresAt: new Date(Date.now() + 60_000).toISOString() };
    const listed = await tools.invoke(project.id, task.id, 'workspace.listFiles', { limit: 1 }, 'list', grant, new AbortController().signal) as { files: string[] };
    assert.equal(listed.files.length, 1);
    assert.ok(!listed.files.some(file => file.includes('.data')));
    const found = await tools.invoke(project.id, task.id, 'workspace.searchText', { query: 'needle' }, 'search', grant, new AbortController().signal) as { matches: Array<{ path: string }> };
    assert.ok(found.matches.some(match => match.path === 'README.md'));
    assert.ok(found.matches.every(match => !match.path.includes('.data')));
    await assert.rejects(tools.invoke(project.id, task.id, 'workspace.listFiles', { path: '..' }, 'escape', grant, new AbortController().signal), /PATH_OUTSIDE_WORKSPACE/);
  } finally { store.close(); rmSync(root, { recursive: true, force: true }); }
});

test('workspace patch requires approval and expected hash then atomically replaces file', async () => {
  const root = mkdtempSync(join(tmpdir(), 'echa-patch-'));
  const store = new Store(':memory:');
  try {
    const file = join(root, 'README.md'); const original = 'before'; const content = 'after';
    writeFileSync(file, original);
    const project = store.createProject('patch'); const task = store.createTask(project.id, 'patch file');
    store.transitionTask(project.id, task.id, 0, 'running');
    const tools = new ToolRegistry(store);
    const grant = { projectId: project.id, scopes: ['workspace.write'], expiresAt: new Date(Date.now() + 60_000).toISOString() };
    const input = { path: 'README.md', expectedSha256: createHash('sha256').update(original).digest('hex'), content, approvalId: 'test-approval' };
    registerWorkspacePatchTool(tools, root, async () => false);
    await assert.rejects(tools.invoke(project.id, task.id, 'workspace.applyPatch', input, 'no-approval', grant, new AbortController().signal), /APPROVAL_REQUIRED/);
    assert.equal(readFileSync(file, 'utf8'), original);
    const approved = new ToolRegistry(store);
    registerWorkspacePatchTool(approved, root, async review => review.path === 'README.md' && review.approvalId === 'test-approval');
    const result = await approved.invoke(project.id, task.id, 'workspace.applyPatch', input, 'approved', grant, new AbortController().signal) as { rollbackAvailable: boolean; updatedSha256: string };
    assert.equal(readFileSync(file, 'utf8'), content);
    assert.equal(result.rollbackAvailable, true);
    assert.equal(result.updatedSha256, createHash('sha256').update(content).digest('hex'));
    const delivered = store.getToolEffect(task.id, 'approved');
    assert.equal(delivered?.state, 'succeeded');
    assert.equal(store.getToolEffectOutbox(delivered!.id)?.state, 'delivered');
    assert.equal(store.getToolEffectOutbox(delivered!.id)?.deliveryAttempts, 1);
  } finally { store.close(); rmSync(root, { recursive: true, force: true }); }
});

test('pending effect after interruption is reconciled without replay', () => {
  const directory = mkdtempSync(join(tmpdir(), 'echa-effect-'));
  const path = join(directory, 'state.db');
  try {
    const first = new Store(path);
    const project = first.createProject('Project');
    const task = first.createTask(project.id, 'External action');
    const dispatched = first.claimToolEffect(project.id, task.id, 'external.action', 'hash', 'one');
    assert.ok(first.claimToolEffectOutboxDispatch(dispatched.id, 'interrupted-worker'));
    first.close();
    const second = new Store(path);
    assert.equal(second.reconcilePendingEffects(), 1);
    assert.equal(second.getToolEffect(task.id, 'one')?.state, 'uncertain');
    const effect = second.getToolEffect(task.id, 'one')!;
    assert.equal(second.getToolEffectOutbox(effect.id)?.state, 'uncertain');
    assert.equal(second.reconcilePendingEffects(), 0);
    assert.equal(second.events(project.id).filter(event => event.type === 'tool.uncertain').length, 1);
    second.close();
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

test('an incomplete external side effect is quarantined, surfaces Inbox review, and prevents automatic or same-key replay', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'echa-crash-effect-'));
  const databasePath = join(directory, 'state.db');
  const externalPath = join(directory, 'external-state.txt');
  let externalExecutions = 0;
  const registerEffect = (registry: ToolRegistry) => registry.register({
    id: 'fixture.externalWrite', scope: 'fixture.write', sideEffect: true,
    validate: (value: unknown): value is { content: string } => Boolean(value && typeof value === 'object' &&
      !Array.isArray(value) && typeof (value as { content?: unknown }).content === 'string'),
    run: async ({ content }: { content: string }, signal: AbortSignal) => {
      externalExecutions++;
      signal.throwIfAborted();
      writeFileSync(externalPath, content, 'utf8');
      // Fault injection at the external-effect / durable-result boundary.
      throw new Error('SIMULATED_CRASH_AFTER_EXTERNAL_CHANGE');
    }
  });

  try {
    const first = new Store(databasePath, 'effect-owner-before-crash');
    const project = first.createProject('Crash recovery');
    const task = first.createTask(project.id, 'Apply one external change');
    const lease = first.claimTaskRunLease(project.id, task.id);
    assert.ok(lease);
    const firstRegistry = new ToolRegistry(first);
    registerEffect(firstRegistry);
    const grant = { projectId: project.id, scopes: ['fixture.write'], expiresAt: new Date(Date.now() + 60_000).toISOString() };
    const input = { content: 'the external change happened once' };
    await assert.rejects(firstRegistry.invoke(project.id, task.id, 'fixture.externalWrite', input,
      'external-change-once', grant, new AbortController().signal), /SIMULATED_CRASH_AFTER_EXTERNAL_CHANGE/);
    assert.equal(readFileSync(externalPath, 'utf8'), input.content);
    const uncertain = first.getToolEffect(task.id, 'external-change-once');
    assert.equal(uncertain?.state, 'uncertain');
    assert.equal(first.getToolEffectOutbox(uncertain!.id)?.state, 'uncertain');
    assert.equal(first.getToolEffectOutbox(uncertain!.id)?.deliveryAttempts, 1);
    assert.equal(first.events(project.id).filter(event => event.type === 'tool.finished').length, 0);
    first.close();

    const restored = new Store(databasePath, 'effect-owner-after-restart');
    try {
      // Simulate the old process lease expiring before the recovery worker claims any work.
      restored.db.prepare('UPDATE task_run_leases SET expires_at=? WHERE project_id=? AND task_id=?')
        .run('2000-01-01T00:00:00.000Z', project.id, task.id);
      assert.deepEqual(restored.reconcileInterruptedExecution(), { uncertainEffects: 0, blockedTasks: 1 });
      assert.equal(restored.getToolEffect(task.id, 'external-change-once')?.state, 'uncertain');
      assert.equal(restored.getTask(project.id, task.id)?.state, 'blocked');
      assert.equal(restored.claimNextTaskLease(project.id), undefined);
      assert.equal(restored.claimTaskRunLease(project.id, task.id), undefined);

      const review = restored.listProjectInbox(project.id)?.items.find(item => item.kind === 'tool-effect-review');
      assert.ok(review);
      assert.equal(review.kind, 'tool-effect-review');
      assert.equal(review.taskId, task.id);
      assert.equal(review.effectId, restored.getToolEffect(task.id, 'external-change-once')?.id);
      assert.equal(review.toolId, 'fixture.externalWrite');
      assert.equal(review.state, 'uncertain');
      assert.equal(review.disposition, null);

      assert.deepEqual(restored.reconcileInterruptedExecution(), { uncertainEffects: 0, blockedTasks: 0 });
      assert.equal(restored.events(project.id).filter(event => event.type === 'tool.uncertain').length, 1);
      assert.equal(restored.events(project.id).filter(event => event.type === 'tool.finished').length, 0);
      assert.equal(readFileSync(externalPath, 'utf8'), input.content);
      assert.equal(externalExecutions, 1);

      // Even a deliberate task recovery cannot replay the uncertain effect with the same key.
      let current = restored.getTask(project.id, task.id)!;
      current = restored.transitionTask(project.id, task.id, current.revision, 'recovering');
      current = restored.transitionTask(project.id, task.id, current.revision, 'queued');
      assert.equal(restored.claimTaskRunLease(project.id, task.id), undefined,
        'the regular task lease queue must reject work that still has an uncertain effect');
      current = restored.transitionTask(project.id, task.id, current.revision, 'running');
      const retryRegistry = new ToolRegistry(restored);
      registerEffect(retryRegistry);
      await assert.rejects(retryRegistry.invoke(project.id, task.id, 'fixture.externalWrite', input,
        'external-change-once', grant, new AbortController().signal), /UNCERTAIN_EFFECT/);
      assert.equal(externalExecutions, 1);
      assert.equal(readFileSync(externalPath, 'utf8'), input.content);
      current = restored.getTask(project.id, task.id)!;
      restored.transitionTask(project.id, task.id, current.revision, 'blocked', 'The external effect still needs review.');
    } finally { restored.close(); }
  } finally { rmSync(directory, { recursive: true, force: true }); }
});
