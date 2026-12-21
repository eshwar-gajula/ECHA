import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Harness } from '../src/harness.js';
import { ModelRegistry } from '../src/models.js';
import { InferenceAdmission } from '../src/inference-admission.js';
import { Store } from '../src/storage.js';
import { createApi } from '../src/api.js';
import { loadNativeWorkspaceAddon } from '../src/native-workspace.js';
import { captureWorkspaceDirectoryIdentity } from '../src/workspace-boundary.js';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash, randomBytes } from 'node:crypto';

const token = randomBytes(32).toString('hex');
const nativeWorkspaceAddon = loadNativeWorkspaceAddon();

test('malformed completion and question batches are retried without executing any tools', async () => {
  const store = new Store(':memory:');
  try {
    const project = store.createProject('Tool ordering');
    const task = store.createTask(project.id, 'Record the result');
    let turn = 0;
    const registry = new ModelRegistry([{ id: 'local', kind: 'local', baseUrl: 'http://127.0.0.1:11411/v1' }],
      (async (input: string | URL | Request, init?: RequestInit) => {
        if (String(input).endsWith('/models')) return Response.json({ data: [{ id: 'local-model', capabilities: ['chat', 'tools'] }] });
        const request = input instanceof Request ? input : new Request(input, init);
        const body = await request.json() as { messages: Array<{ content: string }> };
        const index = turn++;
        if (index > 0) assert.ok(body.messages.some(message => message.content.includes('tool calls were not executed')));
        const call = (name: string, args: object) => ({ type: 'function', function: { name, arguments: JSON.stringify(args) } });
        const calls = index === 0 ? [call('task_recordCompletion', { evidence: 'Premature' }), call('task_askUser', { question: 'Question?' })]
          : index === 1 ? [call('task_askUser', { question: 'Question?' }), call('task_askUser', { question: 'Another?' })]
          : [call('task_recordCompletion', { evidence: 'Complete' })];
        return Response.json({ choices: [{ message: { tool_calls: calls } }] });
      }) as typeof fetch);
    const result = await new Harness(store, registry).runNext(project.id, { privacy: 'local-only', taskId: task.id }, () => {});
    assert.equal(result?.state, 'verifying', result?.evidence);
    assert.equal(turn, 3);
    assert.equal(Number(store.db.prepare('SELECT count(*) AS n FROM agent_questions WHERE task_id=?').get(task.id)?.n), 0);
    registry.dispose();
  } finally { store.close(); }
});

test('native patch proposals preserve the original UTF-8 BOM in their hash and rollback', { skip: !nativeWorkspaceAddon }, async () => {
  const root = mkdtempSync(join(tmpdir(), 'echa-patch-bom-'));
  const previousRoot = process.env.ECHA_WORKSPACE_ROOT;
  const store = new Store(':memory:'), registry = new ModelRegistry([]);
  const original = '\uFEFFexport const value = 1;\n', replacement = '\uFEFFexport const value = 2;\n';
  try {
    process.env.ECHA_WORKSPACE_ROOT = root;
    writeFileSync(join(root, 'app.ts'), original);
    const project = store.createProject('BOM patch'), task = store.createTask(project.id, 'Update value');
    store.transitionTask(project.id, task.id, 0, 'running');
    store.setTaskWorkspaceIdentity(project.id, task.id, (await captureWorkspaceDirectoryIdentity(root))!);
    const api = createApi(store, token, registry, undefined, new Harness(store, registry, root, undefined, undefined, nativeWorkspaceAddon!));
    const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
    const proposed = await api.request(`/v1/projects/${project.id}/tasks/${task.id}/workspace/patch-proposals`, {
      method: 'POST', headers, body: JSON.stringify({ path: 'app.ts', originalSha256: createHash('sha256').update(original).digest('hex'), content: replacement })
    });
    assert.equal(proposed.status, 201);
    const { id } = await proposed.json() as { id: string };
    const act = (action: string) => api.request(`/v1/projects/${project.id}/patch-proposals/${id}/${action}`, { method: 'POST', headers });
    assert.equal((await act('approve')).status, 201);
    assert.equal((await act('apply')).status, 200);
    assert.equal(readFileSync(join(root, 'app.ts'), 'utf8'), replacement);
    assert.equal((await act('rollback')).status, 200);
    assert.equal(readFileSync(join(root, 'app.ts'), 'utf8'), original);
    await api.dispose();
  } finally {
    registry.dispose(); store.close();
    if (previousRoot === undefined) delete process.env.ECHA_WORKSPACE_ROOT; else process.env.ECHA_WORKSPACE_ROOT = previousRoot;
    rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});



test('native agent can correct a stale patch precondition without writing the workspace', { skip: !nativeWorkspaceAddon }, async () => {
  const root = mkdtempSync(join(tmpdir(), 'echa-patch-correction-'));
  const previousRoot = process.env.ECHA_WORKSPACE_ROOT;
  const store = new Store(':memory:');
  let registry: ModelRegistry | undefined;
  try {
    process.env.ECHA_WORKSPACE_ROOT = root;
    const original = 'export const value = 1;';
    writeFileSync(join(root, 'app.ts'), original);
    const project = store.createProject('Patch correction'), task = store.createTask(project.id, 'Propose an update to app.ts');
    let turn = 0;
    registry = new ModelRegistry([{ id: 'local', kind: 'local', baseUrl: 'http://127.0.0.1:11411/v1' }],
      (async (input: string | URL | Request, init?: RequestInit) => {
        if (String(input).endsWith('/models')) return Response.json({ data: [{ id: 'local-model', capabilities: ['chat', 'tools'] }] });
        const request = input instanceof Request ? input : new Request(input, init);
        const body = await request.json() as { messages: Array<{ role: string; content: string }> };
        const step = turn++;
        if (step === 1) assert.ok(body.messages.some(message => message.role === 'tool' && message.content.includes('PATCH_PRECONDITION_FAILED')));
        const name = step === 0 ? 'workspace_proposePatch' : step === 1 ? 'workspace_proposePatch' : 'task_recordCompletion';
        const args = step < 2 ? { path: 'app.ts', expectedSha256: step === 0 ? '0'.repeat(64) : createHash('sha256').update(original).digest('hex'),
          content: 'export const value = 2;' } : { evidence: 'Saved the proposal for review.' };
        return Response.json({ choices: [{ message: { tool_calls: [{ type: 'function', function: { name, arguments: JSON.stringify(args) } }] } }] });
      }) as typeof fetch);
    const result = await new Harness(store, registry, root, undefined, undefined, nativeWorkspaceAddon!).runNext(project.id,
      { privacy: 'local-only', workspaceRoot: root, taskId: task.id }, () => {});
    assert.equal(result?.state, 'verifying', result?.evidence);
    assert.equal(turn, 3);
    assert.equal(Number(store.db.prepare('SELECT count(*) AS n FROM patch_proposals WHERE task_id=?').get(task.id)?.n), 1);
    assert.equal(readFileSync(join(root, 'app.ts'), 'utf8'), original);
  } finally {
    registry?.dispose(); store.close();
    if (previousRoot === undefined) delete process.env.ECHA_WORKSPACE_ROOT; else process.env.ECHA_WORKSPACE_ROOT = previousRoot;
    rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});


test('native agent proposes a new file without writing it before approval', { skip: !nativeWorkspaceAddon }, async () => {
  const root = mkdtempSync(join(tmpdir(), 'echa-create-proposal-'));
  const previous = process.env.ECHA_WORKSPACE_ROOT;
  const store = new Store(':memory:');
  let registry: ModelRegistry | undefined;
  try {
    process.env.ECHA_WORKSPACE_ROOT = root;
    const project = store.createProject('New file'), task = store.createTask(project.id, 'Propose a new module');
    let turn = 0;
    registry = new ModelRegistry([{ id: 'local', kind: 'local', baseUrl: 'http://127.0.0.1:11411/v1' }],
      (async (input: string | URL | Request, init?: RequestInit) => {
        if (String(input).endsWith('/models')) return Response.json({ data: [{ id: 'local-model', capabilities: ['chat', 'tools'] }] });
        const request = input instanceof Request ? input : new Request(input, init);
        const body = await request.json() as { tools: Array<{ function: { name: string } }> };
        assert.ok(body.tools.some(tool => tool.function.name === 'workspace_proposeCreate'));
        const name = turn++ === 0 ? 'workspace_proposeCreate' : 'task_recordCompletion';
        const args = name === 'workspace_proposeCreate' ? { path: 'module.ts', content: 'export const value = 1;\n' } : { evidence: 'New module proposal saved for review.' };
        return Response.json({ choices: [{ message: { tool_calls: [{ type: 'function', function: { name, arguments: JSON.stringify(args) } }] } }] });
      }) as typeof fetch);
    const result = await new Harness(store, registry, root, undefined, undefined, nativeWorkspaceAddon!).runNext(project.id,
      { privacy: 'local-only', workspaceRoot: root, taskId: task.id }, () => {});
    assert.equal(result?.state, 'verifying', result?.evidence);
    const proposal = store.db.prepare('SELECT id FROM patch_proposals WHERE task_id=?').get(task.id);
    assert.ok(proposal);
    assert.equal(store.getPatchProposal(project.id, String(proposal.id))?.operation, 'create');
    assert.throws(() => readFileSync(join(root, 'module.ts')), { code: 'ENOENT' });
  } finally {
    registry?.dispose(); store.close();
    if (previous === undefined) delete process.env.ECHA_WORKSPACE_ROOT; else process.env.ECHA_WORKSPACE_ROOT = previous;
    rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

test('unplanned completion reminders renew only after actual tool progress', async () => {
  const root = mkdtempSync(join(tmpdir(), 'echa-reminder-progress-')), store = new Store(':memory:');
  writeFileSync(join(root, 'source.txt'), 'Observed source');
  let turns = 0;
  const registry = new ModelRegistry([{ id: 'local', kind: 'local', baseUrl: 'http://127.0.0.1:11411/v1' }],
    (async (input: string | URL | Request, init?: RequestInit) => {
      if (String(input).endsWith('/models')) return Response.json({ data: [{ id: 'local-model', capabilities: ['chat', 'tools'] }] });
      const request = input instanceof Request ? input : new Request(input, init);
      const body = await request.json() as { messages: Array<{ content: string }> };
      const index = turns++;
      if (index === 3) assert.ok(body.messages.filter(message => message.content.includes('task result has not been recorded')).length >= 2);
      if (index === 0 || index === 2) return Response.json({ choices: [{ message: { content: 'Working on the task.' } }] });
      const call = index === 1 ? { name: 'workspace_readText', arguments: '{"path":"source.txt"}' }
        : { name: 'task_recordCompletion', arguments: '{"evidence":"Read source.txt."}' };
      return Response.json({ choices: [{ message: { tool_calls: [{ type: 'function', function: call }] } }] });
    }) as typeof fetch);
  try {
    const project = store.createProject('Reminder'), task = store.createTask(project.id, 'Read source.txt');
    const result = await new Harness(store, registry, root).runNext(project.id,
      { privacy: 'local-only', workspaceRoot: root, taskId: task.id }, () => {});
    assert.equal(result?.state, 'verifying', result?.evidence);
    assert.equal(turns, 4);
  } finally { registry.dispose(); store.close(); rmSync(root, { recursive: true, force: true }); }
});


test('repeated identical native patch calls reuse the pending proposal', { skip: !nativeWorkspaceAddon }, async () => {
  const root = mkdtempSync(join(tmpdir(), 'echa-patch-repeat-')), store = new Store(':memory:');
  const previous = process.env.ECHA_WORKSPACE_ROOT;
  const original = 'export const value = 1;';
  writeFileSync(join(root, 'app.ts'), original);
  let turn = 0;
  const registry = new ModelRegistry([{ id: 'local', kind: 'local', baseUrl: 'http://127.0.0.1:11411/v1' }],
    (async (input: string | URL | Request, init?: RequestInit) => {
      if (String(input).endsWith('/models')) return Response.json({ data: [{ id: 'local-model', capabilities: ['chat', 'tools'] }] });
      const request = input instanceof Request ? input : new Request(input, init);
      const body = await request.json() as { messages: Array<{ content: string }> };
      const step = turn++;
      if (step === 2) assert.ok(body.messages.some(message => message.content.includes('reviewable patch proposal is saved')));
      const name = step < 2 ? 'workspace_proposePatch' : 'task_recordCompletion';
      const args = step < 2 ? { path: 'app.ts', expectedSha256: createHash('sha256').update(original).digest('hex'), content: 'export const value = 2;' }
        : { evidence: 'Saved the proposal.' };
      return Response.json({ choices: [{ message: { tool_calls: [{ type: 'function', function: { name, arguments: JSON.stringify(args) } }] } }] });
    }) as typeof fetch);
  try {
    process.env.ECHA_WORKSPACE_ROOT = root;
    const project = store.createProject('Repeated proposal'), task = store.createTask(project.id, 'Propose a value change');
    const result = await new Harness(store, registry, root, undefined, undefined, nativeWorkspaceAddon!).runNext(project.id,
      { privacy: 'local-only', workspaceRoot: root, taskId: task.id }, () => {});
    assert.equal(result?.state, 'verifying', result?.evidence);
    assert.equal(Number(store.db.prepare('SELECT count(*) AS n FROM patch_proposals WHERE task_id=?').get(task.id)?.n), 1);
    assert.equal(readFileSync(join(root, 'app.ts'), 'utf8'), original);
  } finally {
    registry.dispose(); store.close();
    if (previous === undefined) delete process.env.ECHA_WORKSPACE_ROOT; else process.env.ECHA_WORKSPACE_ROOT = previous;
    rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});


test('native edit proposals preserve surrounding bytes and reject ambiguous matches', { skip: !nativeWorkspaceAddon }, async () => {
  const root = mkdtempSync(join(tmpdir(), 'echa-exact-edit-')), store = new Store(':memory:');
  const previous = process.env.ECHA_WORKSPACE_ROOT;
  const original = '\uFEFFexport const a = 1;\nexport const b = 1;\n';
  writeFileSync(join(root, 'app.ts'), original);
  let turn = 0;
  const registry = new ModelRegistry([{ id: 'local', kind: 'local', baseUrl: 'http://127.0.0.1:11411/v1' }],
    (async (input: string | URL | Request, init?: RequestInit) => {
      if (String(input).endsWith('/models')) return Response.json({ data: [{ id: 'local-model', capabilities: ['chat', 'tools'] }] });
      const request = input instanceof Request ? input : new Request(input, init);
      const body = await request.json() as { messages: Array<{ content: string }> };
      const step = turn++;
      if (step === 1) assert.ok(body.messages.some(message => message.content.includes('PATCH_MATCH_NOT_UNIQUE')));
      const name = step < 2 ? 'workspace_proposeEdit' : 'task_recordCompletion';
      const args = step < 2 ? { path: 'app.ts', expectedSha256: createHash('sha256').update(original).digest('hex'),
        oldText: step === 0 ? '= 1;' : 'a = 1;', newText: step === 0 ? '= 2;' : 'a = 2;' } : { evidence: 'Saved the exact edit.' };
      return Response.json({ choices: [{ message: { tool_calls: [{ type: 'function', function: { name, arguments: JSON.stringify(args) } }] } }] });
    }) as typeof fetch);
  try {
    process.env.ECHA_WORKSPACE_ROOT = root;
    const project = store.createProject('Exact edit'), task = store.createTask(project.id, 'Propose an exact edit');
    const result = await new Harness(store, registry, root, undefined, undefined, nativeWorkspaceAddon!).runNext(project.id,
      { privacy: 'local-only', workspaceRoot: root, taskId: task.id }, () => {});
    assert.equal(result?.state, 'verifying', result?.evidence);
    const row = store.db.prepare('SELECT new_content AS content FROM patch_proposals WHERE task_id=?').get(task.id) as { content: string };
    assert.equal(row.content, original.replace('a = 1;', 'a = 2;'));
    assert.equal(readFileSync(join(root, 'app.ts'), 'utf8'), original);
  } finally {
    registry.dispose(); store.close();
    if (previous === undefined) delete process.env.ECHA_WORKSPACE_ROOT; else process.env.ECHA_WORKSPACE_ROOT = previous;
    rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});


test('native patch proposals reject credential-bearing replacement content', { skip: !nativeWorkspaceAddon }, async () => {
  const root = mkdtempSync(join(tmpdir(), 'echa-patch-private-')), store = new Store(':memory:');
  const previous = process.env.ECHA_WORKSPACE_ROOT, original = 'export const value = 1;';
  const registry = new ModelRegistry([{ id: 'local', kind: 'local', baseUrl: 'http://127.0.0.1:11411/v1' }],
    (async (input: string | URL | Request) => String(input).endsWith('/models')
      ? Response.json({ data: [{ id: 'local-model', capabilities: ['chat', 'tools'] }] })
      : Response.json({ choices: [{ message: { tool_calls: [{ type: 'function', function: { name: 'workspace_proposePatch',
        arguments: JSON.stringify({ path: 'app.ts', expectedSha256: createHash('sha256').update(original).digest('hex'),
          content: ['api', 'key'].join('_') + '=' + ['sk', 'A'.repeat(24)].join('-') }) } }] } }] })) as typeof fetch);
  try {
    process.env.ECHA_WORKSPACE_ROOT = root; writeFileSync(join(root, 'app.ts'), original);
    const project = store.createProject('Private patch'), task = store.createTask(project.id, 'Update source');
    const result = await new Harness(store, registry, root, undefined, undefined, nativeWorkspaceAddon!).runNext(project.id,
      { privacy: 'local-only', workspaceRoot: root, taskId: task.id }, () => {});
    assert.notEqual(result?.state, 'verifying');
    assert.equal(Number(store.db.prepare('SELECT count(*) AS n FROM patch_proposals WHERE task_id=?').get(task.id)?.n), 0);
    assert.equal(readFileSync(join(root, 'app.ts'), 'utf8'), original);
  } finally {
    registry.dispose(); store.close();
    if (previous === undefined) delete process.env.ECHA_WORKSPACE_ROOT; else process.env.ECHA_WORKSPACE_ROOT = previous;
    rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

test('workspace read errors allow a bounded correction without exposing paths or swallowing authorization failures', async () => {
  const root = mkdtempSync(join(tmpdir(), 'echa-workspace-correction-'));
  writeFileSync(join(root, 'current.txt'), 'Current report');
  const store = new Store(':memory:');
  try {
    const project = store.createProject('Workspace correction');
    const task = store.createTask(project.id, 'Read current.txt');
    let turn = 0;
    const registry = new ModelRegistry([{ id: 'local', kind: 'local', baseUrl: 'http://127.0.0.1:11411/v1' }],
      (async (input: string | URL | Request, init?: RequestInit) => {
        if (String(input).endsWith('/models')) return Response.json({ data: [{ id: 'local-model', capabilities: ['chat', 'tools'] }] });
        const request = input instanceof Request ? input : new Request(input, init);
        const body = await request.json() as { messages: Array<{ role: string; content: string }> };
        const step = turn++;
        if (step === 1) {
          const correction = body.messages.find(message => message.role === 'tool' && message.content.includes('WORKSPACE_ENTRY_UNAVAILABLE'));
          assert.ok(correction);
          assert.doesNotMatch(correction.content, /absent\.txt/u);
        }
        const call = step === 0 ? { name: 'workspace_readText', arguments: JSON.stringify({ path: 'absent.txt' }) }
          : step === 1 ? { name: 'workspace_readText', arguments: JSON.stringify({ path: 'current.txt' }) }
            : { name: 'task_recordCompletion', arguments: JSON.stringify({ evidence: 'Current report' }) };
        return Response.json({ choices: [{ message: { tool_calls: [{ type: 'function', function: call }] } }] });
      }) as typeof fetch);
    const result = await new Harness(store, registry, root).runNext(project.id,
      { privacy: 'local-only', workspaceRoot: root, taskId: task.id }, () => {});
    assert.equal(result?.state, 'verifying', result?.evidence);
    assert.equal(turn, 3);
    assert.deepEqual(store.getTaskWorkspaceCompletionClaims(project.id, task.id).map(claim => claim.path), ['current.txt']);
  } finally { store.close(); rmSync(root, { recursive: true, force: true }); }
});

test('workspace path escape remains blocked without a correction turn', async () => {
  const root = mkdtempSync(join(tmpdir(), 'echa-workspace-escape-'));
  const store = new Store(':memory:');
  try {
    const project = store.createProject('Workspace boundary');
    const task = store.createTask(project.id, 'Attempt a path outside the workspace');
    let turns = 0;
    const registry = new ModelRegistry([{ id: 'local', kind: 'local', baseUrl: 'http://127.0.0.1:11411/v1' }],
      (async (input: string | URL | Request) => {
        if (String(input).endsWith('/models')) return Response.json({ data: [{ id: 'local-model', capabilities: ['chat', 'tools'] }] });
        turns++;
        return Response.json({ choices: [{ message: { tool_calls: [{ type: 'function', function: {
          name: 'workspace_readText', arguments: JSON.stringify({ path: '../outside.txt' })
        } }] } }] });
      }) as typeof fetch);
    const result = await new Harness(store, registry, root).runNext(project.id,
      { privacy: 'local-only', workspaceRoot: root, taskId: task.id }, () => {});
    assert.equal(result?.state, 'failed'); assert.equal(turns, 1);
    assert.doesNotMatch(result?.evidence ?? '', /outside\.txt/u);
  } finally { store.close(); rmSync(root, { recursive: true, force: true }); }
});

test('bounded harness records model-reported completion for independent verification, never auto-completes', async () => {
  const store = new Store(':memory:');
  try {
    const project = store.createProject('Agent project');
    const task = store.createTask(project.id, 'Do something');
    let requests = 0;
    const registry = new ModelRegistry([{ id: 'local', kind: 'local', baseUrl: 'http://127.0.0.1:11411/v1' }],
      (async (input: string | URL | Request, init?: RequestInit) => {
        if (String(input).endsWith('/models')) return Response.json({ data: [{ id: 'local-model', capabilities: ['chat', 'tools'] }] });
        requests++;
        if (requests === 1) return Response.json({ choices: [{ message: { content: 'The observation is ready.' } }] });
        assert.match(String(init?.body), /task result has not been recorded.*call task_recordCompletion now/is,
          'the unplanned task gets one bounded reminder when a model answers in prose');
        return Response.json({ choices: [{ message: { tool_calls: [{ type: 'function', function: { name: 'task_recordCompletion', arguments: '{"evidence":"I finished"}' } }] } }] });
      }) as typeof fetch);
    const harness = new Harness(store, registry);
    const events: string[] = [];
    const result = await harness.runNext(project.id, { privacy: 'local-only' }, event => events.push(event.type));
    assert.equal(result?.id, task.id);
    assert.equal(result?.state, 'verifying');
    assert.match(result?.evidence ?? '', /awaiting independent review/);
    assert.equal(requests, 2);
    assert.deepEqual(events, ['task.started', 'task.progress']);
    assert.equal(store.events(project.id).filter(event => event.type === 'tool.finished').length, 1);
    const verified = await harness.verify(project.id, task.id, 'No code or files were changed by this task.', []);
    assert.equal(verified.state, 'blocked');
    assert.notEqual(verified.state, 'completed');
  } finally { store.close(); }
});

test('harness corrects invalid workspace read input without executing it, and keeps private paths denied', async () => {
  const root = mkdtempSync(join(tmpdir(), 'echa-workspace-input-')), store = new Store(':memory:');
  writeFileSync(join(root, 'report.txt'), 'Summary');
  try {
    for (const privatePath of [false, true]) {
      const project = store.createProject('Workspace input validation');
      const task = store.createTask(project.id, 'Read report.txt and report the text.');
      let requests = 0;
      const registry = new ModelRegistry([{ id: 'local', kind: 'local', baseUrl: 'http://127.0.0.1:11411/v1' }],
        (async (input: string | URL | Request, init?: RequestInit) => {
          if (String(input).endsWith('/models')) return Response.json({ data: [{ id: 'local-model', capabilities: ['chat', 'tools'] }] });
          const request = input instanceof Request ? input : new Request(input, init);
          const payload = await request.json() as { messages: Array<{ role: string; content: string }> };
          const turn = requests++;
          if (turn === 1) assert.ok(payload.messages.some(message => message.role === 'tool' && message.content.includes('INVALID_TOOL_INPUT')));
          const name = turn < 2 ? 'workspace_readText' : 'task_recordCompletion';
          const args = turn === 0 ? { path: privatePath ? '.env' : '/invalid-root' } : turn === 1 ? { path: 'report.txt' } : { evidence: 'Summary' };
          return Response.json({ choices: [{ message: { tool_calls: [{ type: 'function', function: { name, arguments: JSON.stringify(args) } }] } }] });
        }) as typeof fetch);
      const result = await new Harness(store, registry, root).runNext(project.id, { privacy: 'local-only', taskId: task.id, workspaceRoot: root }, () => {});
      assert.equal(result?.state, privatePath ? 'failed' : 'verifying');
      assert.equal(requests, privatePath ? 1 : 3);
      assert.equal(store.events(project.id).filter(event => event.type === 'tool.finished').length, privatePath ? 0 : 2);
    }
  } finally { store.close(); rmSync(root, { recursive: true, force: true }); }
});

test('harness gives read-only tools and completion reports a bounded correction turn after invalid input', async () => {
  const store = new Store(':memory:');
  try {
    const project = store.createProject('Recover invalid tool input');
    const task = store.createTask(project.id, 'Report a short local observation');
    let requests = 0;
    const registry = new ModelRegistry([{ id: 'local', kind: 'local', baseUrl: 'http://127.0.0.1:11411/v1' }],
      (async (input: string | URL | Request, init?: RequestInit) => {
        if (String(input).endsWith('/models')) return Response.json({ data: [{ id: 'local-model', capabilities: ['chat', 'tools'] }] });
        requests++;
        const request = input instanceof Request ? input : new Request(input, init);
        const payload = await request.json() as { messages: Array<{ role: string; content: string }> };
        if (requests === 1) return Response.json({ choices: [{ message: { tool_calls: [{ type: 'function', function: {
          name: 'task_recordCompletion', arguments: JSON.stringify({ evidence: '', unexpected: true })
        } }] } }] });
        assert.ok(payload.messages.some(message => message.role === 'tool' && message.content.includes('INVALID_TOOL_INPUT') &&
          message.content.includes('between 1 and 4000 characters')),
          'the correction response names the safe validation issue without echoing rejected content');
        return Response.json({ choices: [{ message: { tool_calls: [{ type: 'function', function: {
          name: 'task_recordCompletion', arguments: JSON.stringify({ evidence: 'A short local observation is ready for review.' })
        } }] } }] });
      }) as typeof fetch);
    const harness = new Harness(store, registry);
    const result = await harness.runNext(project.id, { privacy: 'local-only', taskId: task.id }, () => {});
    assert.equal(result?.state, 'verifying', result?.evidence ?? 'no task result');
    assert.match(result?.evidence ?? '', /short local observation/u);
    assert.equal(requests, 2);
  } finally { store.close(); }
});

test('workspace claim verification preserves paths with spaces and concurrent requests use one task revision', async () => {
  const root = mkdtempSync(join(tmpdir(), 'echa-assignment-space-path-'));
  mkdirSync(join(root, 'docs'), { recursive: true });
  writeFileSync(join(root, 'docs', 'release notes.md'), 'Release version: 3.2.1\n');
  const store = new Store(':memory:');
  let app: ReturnType<typeof createApi> | undefined;
  try {
    const project = store.createProject('Workspace claim path');
    const parent = store.createTask(project.id, 'Verify a delegated workspace report');
    const assignment = store.createAgentAssignment(project.id, parent.id, {
      specialist: 'research', objective: 'Read the release note', acceptance: 'Return its version with file evidence'
    }, 'workspace-claim-space-path');
    let modelCalls = 0;
    const registry = new ModelRegistry([{ id: 'local', kind: 'local', baseUrl: 'http://127.0.0.1:11411/v1' }],
      (async (input: string | URL | Request) => {
        if (String(input).endsWith('/models')) return Response.json({ data: [{ id: 'local-model', capabilities: ['chat', 'tools'] }] });
        modelCalls += 1;
        const name = modelCalls === 1 ? 'workspace_readText' : 'task_recordCompletion';
        const args = modelCalls === 1 ? { path: 'docs/release notes.md' } : {
          evidence: 'I read the release note and found version 3.2.1.',
          claims: [{ key: 'release.version', value: '3.2.1', support: 'The release note names version 3.2.1.' }]
        };
        return Response.json({ choices: [{ message: { tool_calls: [{ type: 'function', function: {
          name, arguments: JSON.stringify(args)
        } }] } }] });
      }) as typeof fetch);
    const harness = new Harness(store, registry, root);
    app = createApi(store, token, undefined, undefined, harness);
    const completedByModel = await harness.runNext(project.id,
      { privacy: 'local-only', workspaceRoot: root, taskId: assignment.childTaskId }, () => {});
    assert.equal(completedByModel?.state, 'verifying');
    assert.equal(modelCalls, 2);
    const durable = store.getAgentAssignment(project.id, parent.id, assignment.id)!;
    assert.deepEqual(durable.workspaceClaims.map(claim => claim.path), ['docs/release notes.md']);
    assert.equal(durable.workspaceClaims[0]?.kind, 'workspace.readText');

    const path = `/v1/projects/${project.id}/tasks/${assignment.childTaskId}/verify`;
    const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
    const request = () => app!.request(path, { method: 'POST', headers, body: JSON.stringify({
      evidence: 'I independently checked the release note and verified the reported version.', claims: durable.workspaceClaims
    }) });
    const responses = await Promise.all([request(), request()]);
    assert.deepEqual(responses.map(response => response.status).sort(), [200, 409]);
    assert.equal(store.getTask(project.id, assignment.childTaskId)?.state, 'completed');
    const terminalTransitions = store.events(project.id).filter(event => event.type === 'task.transitioned' &&
      (event.payload as { id?: string; to?: string }).id === assignment.childTaskId &&
      (event.payload as { to?: string }).to === 'completed');
    assert.equal(terminalTransitions.length, 1);
  } finally { app?.dispose(); store.close(); rmSync(root, { recursive: true, force: true }); }
});

test('model prose cannot forge structured workspace proof or manually accept a bound assignment', async () => {
  const root = mkdtempSync(join(tmpdir(), 'echa-assignment-forged-workspace-proof-'));
  mkdirSync(join(root, 'docs'), { recursive: true });
  writeFileSync(join(root, 'docs', 'release notes.md'), 'Release version: 3.2.1\n');
  const store = new Store(':memory:');
  try {
    const project = store.createProject('Reject forged workspace proof');
    const parent = store.createTask(project.id, 'Review a specialist workspace report');
    const assignment = store.createAgentAssignment(project.id, parent.id, {
      specialist: 'research', objective: 'Read the release note', acceptance: 'Return its version with file evidence'
    }, 'forged-workspace-claim');
    const sha256 = createHash('sha256').update('Release version: 3.2.1\n').digest('hex');
    const registry = new ModelRegistry([{ id: 'local', kind: 'local', baseUrl: 'http://127.0.0.1:11411/v1' }],
      (async (input: string | URL | Request) => {
        if (String(input).endsWith('/models')) return Response.json({ data: [{ id: 'local-model', capabilities: ['chat', 'tools'] }] });
        return Response.json({ choices: [{ message: { tool_calls: [{ type: 'function', function: {
          name: 'task_recordCompletion', arguments: JSON.stringify({
            evidence: `Claimed read: workspace.readText docs/release notes.md sha256=${sha256}`
          })
        } }] } }] });
      }) as typeof fetch);
    const harness = new Harness(store, registry, root);
    const reported = await harness.runNext(project.id,
      { privacy: 'local-only', workspaceRoot: root, taskId: assignment.childTaskId }, () => {});
    assert.equal(reported?.state, 'verifying');
    assert.deepEqual(store.getAgentAssignment(project.id, parent.id, assignment.id)?.workspaceClaims, []);
    const claim = [{ kind: 'workspace.readText' as const, path: 'docs/release notes.md', sha256 }];
    await assert.rejects(harness.verify(project.id, assignment.childTaskId,
      'I manually checked and approve the reported source.', claim, undefined, 'accept'), /INVALID_ASSIGNMENT_REVIEW/);
    await assert.rejects(harness.verify(project.id, assignment.childTaskId,
      'I manually rejected the reported source after checking it.', claim, undefined, 'reject'), /INVALID_ASSIGNMENT_REVIEW/);
    const rejected = await harness.verify(project.id, assignment.childTaskId,
      'I attempted to verify the file but no successful workspace read was recorded.', claim);
    assert.equal(rejected.state, 'blocked');
  } finally { store.close(); rmSync(root, { recursive: true, force: true }); }
});

test('unbound specialist outcomes require an explicit human decision and preserve reported claims', async () => {
  const store = new Store(':memory:');
  try {
    const project = store.createProject('Unbound specialist review');
    const parent = store.createTask(project.id, 'Review specialist reports');
    const harness = new Harness(store, new ModelRegistry([]));
    for (const decision of ['accept', 'reject'] as const) {
      const assignment = store.createAgentAssignment(project.id, parent.id, {
        specialist: decision === 'accept' ? 'review' : 'testing',
        objective: `Check ${decision} flow`, acceptance: 'Submit evidence for a human review'
      }, `unbound-${decision}`);
      let child = store.getTask(project.id, assignment.childTaskId)!;
      child = store.transitionTask(project.id, child.id, child.revision, 'running');
      store.recordAgentAssignmentResult(project.id, child.id, `result-${decision}`, {
        evidence: 'Specialist report is stored for review.', claims: [{ key: 'review.outcome', value: decision, support: 'Specialist-reported support.' }]
      });
      child = store.transitionTask(project.id, child.id, child.revision, 'verifying');
      const review = 'I independently reviewed the supplied work and confirmed the task outcome.';
      await assert.rejects(harness.verify(project.id, child.id, review, []), /INVALID_VERIFICATION_EVIDENCE/);
      const result = await harness.verify(project.id, child.id, review, [], undefined, decision);
      assert.equal(result.state, decision === 'accept' ? 'completed' : 'blocked');
      assert.equal(store.listAgentAssignments(project.id, parent.id).find(item => item.id === assignment.id)?.results[0]?.claimState, 'reported');
    }
  } finally { store.close(); }
});

test('targeted harness run claims only the requested queued task and leaves older queued work untouched', async () => {
  const store = new Store(':memory:');
  try {
    const project = store.createProject('Targeted engineering run');
    const older = store.createTask(project.id, 'Older queued objective');
    const requested = store.createTask(project.id, 'Requested conversation objective');
    const registry = new ModelRegistry([{ id: 'local', kind: 'local', baseUrl: 'http://127.0.0.1:11411/v1' }],
      (async (input: string | URL | Request) => {
        if (String(input).endsWith('/models')) return Response.json({ data: [{ id: 'local-model', capabilities: ['chat', 'tools'] }] });
        return Response.json({ choices: [{ message: { tool_calls: [{ type: 'function', function: {
          name: 'task_recordCompletion', arguments: JSON.stringify({ evidence: `Finished ${requested.id}` })
        } }] } }] });
      }) as typeof fetch);
    const result = await new Harness(store, registry).runNext(project.id,
      { privacy: 'local-only', taskId: requested.id }, () => {});
    assert.equal(result?.id, requested.id);
    assert.equal(result?.state, 'verifying', 'Task model evidence still requires independent verification.');
    assert.equal(store.getTask(project.id, older.id)?.state, 'queued',
      'A targeted Engineering conversation must not run an older unrelated task.');
    assert.equal(store.getTask(project.id, requested.id)?.state, 'verifying');
  } finally { store.close(); }
});

test('targeted harness run does not fall back to a different task when the requested task is not queued', async () => {
  const store = new Store(':memory:');
  try {
    const project = store.createProject('Targeted task readiness');
    const queued = store.createTask(project.id, 'Must remain queued');
    const requested = store.createTask(project.id, 'Not ready for another run');
    store.transitionTask(project.id, requested.id, requested.revision, 'cancelled');
    let providerCalls = 0;
    const registry = new ModelRegistry([{ id: 'local', kind: 'local', baseUrl: 'http://127.0.0.1:11411/v1' }],
      (async (input: string | URL | Request) => {
        if (String(input).endsWith('/models')) return Response.json({ data: [{ id: 'local-model', capabilities: ['chat', 'tools'] }] });
        providerCalls++;
        return Response.json({ choices: [{ message: { tool_calls: [{ type: 'function', function: {
          name: 'task_recordCompletion', arguments: '{"evidence":"must not run"}'
        } }] } }] });
      }) as typeof fetch);
    const result = await new Harness(store, registry).runNext(project.id,
      { privacy: 'local-only', taskId: requested.id }, () => {});
    assert.equal(result, undefined);
    assert.equal(providerCalls, 0);
    assert.equal(store.getTask(project.id, queued.id)?.state, 'queued');
  } finally { store.close(); }
});

test('planned harness executes dependency steps in order and only then requests independent verification', async () => {
  const store = new Store(':memory:');
  try {
    const project = store.createProject('Plan execution');
    const task = store.createTask(project.id, 'Inspect two parts');
    store.saveTaskPlan(project.id, task.id, 0, { steps: [
      { id: 'first', objective: 'Inspect first part', acceptance: 'First part inspected', dependsOn: [] },
      { id: 'second', objective: 'Inspect second part', acceptance: 'Second part inspected', dependsOn: ['first'] }
    ] });
    const prompts: string[] = [];
    const registry = new ModelRegistry([{ id: 'local', kind: 'local', baseUrl: 'http://127.0.0.1:11411/v1' }],
      (async (input: string | URL | Request, init?: RequestInit) => {
        if (String(input).endsWith('/models')) return Response.json({ data: [{ id: 'local-model', capabilities: ['chat', 'tools'] }] });
        prompts.push(JSON.stringify(JSON.parse(String(init?.body))));
        return Response.json({ choices: [{ message: { tool_calls: [{ type: 'function', function: {
          name: 'task_recordCompletion', arguments: JSON.stringify({ evidence: `Reported step ${prompts.length}` })
        } }] } }] });
      }) as typeof fetch);
    const result = await new Harness(store, registry).runNext(project.id, { privacy: 'local-only' }, () => {});
    assert.equal(result?.state, 'verifying');
    assert.equal(prompts.length, 2);
    assert.match(prompts[0], /Inspect first part/);
    assert.match(prompts[1], /Inspect second part/);
    assert.equal(store.getTaskPlanReadiness(project.id, task.id)?.readiness.get('first'), 'completed');
    assert.equal(store.getTaskPlanReadiness(project.id, task.id)?.readiness.get('second'), 'completed');
    assert.equal(store.events(project.id).filter(event => event.type === 'task.plan-step-finished').length, 2);
  } finally { store.close(); }
});

test('research specialist receives read-only workspace tools and its completion still awaits verification', async () => {
  const root = mkdtempSync(join(tmpdir(), 'echa-specialist-research-'));
  const store = new Store(':memory:');
  try {
    const project = store.createProject('Research role');
    const task = store.createTask(project.id, 'Inspect the project without changing files');
    store.saveTaskPlan(project.id, task.id, 0, { steps: [{
      id: 'inspect', objective: 'Inspect the project', acceptance: 'Report evidence', specialist: 'research', dependsOn: []
    }] });
    let toolNames: string[] = [];
    let systemInstruction = '';
    const registry = new ModelRegistry([{ id: 'local', kind: 'local', baseUrl: 'http://127.0.0.1:11411/v1' }],
      (async (input: string | URL | Request, init?: RequestInit) => {
        if (String(input).endsWith('/models')) return Response.json({ data: [{ id: 'local-model', capabilities: ['chat', 'tools'] }] });
        const payload = JSON.parse(String(init?.body)) as { tools: Array<{ function: { name: string } }>; messages: Array<{ role: string; content: string }> };
        toolNames = payload.tools.map(tool => tool.function.name);
        systemInstruction = payload.messages.find(message => message.role === 'system')?.content ?? '';
        return Response.json({ choices: [{ message: { tool_calls: [{ type: 'function', function: {
          name: 'task_recordCompletion', arguments: JSON.stringify({ evidence: 'Inspected through read-only workspace tools.' })
        } }] } }] });
      }) as typeof fetch);

    const result = await new Harness(store, registry, root).runNext(project.id,
      { privacy: 'local-only', workspaceRoot: root }, () => {});

    assert.equal(result?.id, task.id);
    assert.equal(result?.state, 'verifying');
    assert.match(systemInstruction, /research specialist/);
    assert.ok(toolNames.includes('workspace_readText'));
    assert.ok(toolNames.includes('task_recordCompletion'));
    assert.ok(!toolNames.includes('workspace_proposePatch'));
  } finally { store.close(); rmSync(root, { recursive: true, force: true }); }
});

test('research specialist cannot forge a workspace patch call that was not advertised', async () => {
  const root = mkdtempSync(join(tmpdir(), 'echa-specialist-forged-tool-'));
  const store = new Store(':memory:');
  try {
    const project = store.createProject('Research role policy');
    const task = store.createTask(project.id, 'Read only');
    store.saveTaskPlan(project.id, task.id, 0, { steps: [{
      id: 'inspect', objective: 'Read only', acceptance: 'No changes', specialist: 'research', dependsOn: []
    }] });
    let offeredPatchTool = false;
    const registry = new ModelRegistry([{ id: 'local', kind: 'local', baseUrl: 'http://127.0.0.1:11411/v1' }],
      (async (input: string | URL | Request, init?: RequestInit) => {
        if (String(input).endsWith('/models')) return Response.json({ data: [{ id: 'local-model', capabilities: ['chat', 'tools'] }] });
        const payload = JSON.parse(String(init?.body)) as { tools: Array<{ function: { name: string } }> };
        offeredPatchTool = payload.tools.some(tool => tool.function.name === 'workspace_proposePatch');
        return Response.json({ choices: [{ message: { tool_calls: [{ type: 'function', function: {
          name: 'workspace_proposePatch', arguments: JSON.stringify({ path: 'README.md', expectedSha256: '0'.repeat(64), content: 'forged' })
        } }] } }] });
      }) as typeof fetch);

    const result = await new Harness(store, registry, root).runNext(project.id,
      { privacy: 'local-only', workspaceRoot: root }, () => {});

    assert.equal(offeredPatchTool, false);
    assert.equal(result?.state, 'failed');
    assert.match(result?.evidence ?? '', /SPECIALIST_TOOL_FORBIDDEN/);
    assert.equal(store.getTaskPlanReadiness(project.id, task.id)?.readiness.get('inspect'), 'failed');
    assert.equal(store.db.prepare('SELECT COUNT(*) AS count FROM patch_proposals WHERE task_id=?').get(task.id)?.count, 0);
  } finally { store.close(); rmSync(root, { recursive: true, force: true }); }
});

test('planned harness gives one bounded completion-tool reminder after a prose response', async () => {
  const store = new Store(':memory:');
  try {
    const project = store.createProject('Reminder');
    const task = store.createTask(project.id, 'Complete a planned check');
    store.saveTaskPlan(project.id, task.id, 0, { steps: [
      { id: 'check', objective: 'Report the check', acceptance: 'Evidence reported', dependsOn: [] }
    ] });
    let calls = 0;
    const registry = new ModelRegistry([{ id: 'local', kind: 'local', baseUrl: 'http://127.0.0.1:11411/v1' }],
      (async (input: string | URL | Request, init?: RequestInit) => {
        if (String(input).endsWith('/models')) return Response.json({ data: [{ id: 'local-model', capabilities: ['chat', 'tools'] }] });
        calls++;
        if (calls === 1) return Response.json({ choices: [{ message: { content: 'The check is ready.' } }] });
        assert.match(String(init?.body), /current plan step is still open/i);
        return Response.json({ choices: [{ message: { tool_calls: [{ type: 'function', function: {
          name: 'task_recordCompletion', arguments: '{"evidence":"Check reported"}'
        } }] } }] });
      }) as typeof fetch);
    const result = await new Harness(store, registry).runNext(project.id, { privacy: 'local-only' }, () => {});
    assert.equal(result?.state, 'verifying');
    assert.equal(calls, 2);
  } finally { store.close(); }
});

test('planned model-call budget stops a step before a second inference request', async () => {
  const root = mkdtempSync(join(tmpdir(), 'echa-plan-model-budget-'));
  const store = new Store(':memory:');
  try {
    const project = store.createProject('Model budget');
    const task = store.createTask(project.id, 'List the project');
    store.saveTaskPlan(project.id, task.id, 0, { steps: [
      { id: 'list', objective: 'List files', acceptance: 'List returned', dependsOn: [], budget: { maxModelCalls: 1 } }
    ] });
    let calls = 0;
    const registry = new ModelRegistry([{ id: 'local', kind: 'local', baseUrl: 'http://127.0.0.1:11411/v1' }],
      (async (input: string | URL | Request) => {
        if (String(input).endsWith('/models')) return Response.json({ data: [{ id: 'local-model', capabilities: ['chat', 'tools'] }] });
        calls++;
        return Response.json({ choices: [{ message: { tool_calls: [{ type: 'function', function: {
          name: 'workspace_listFiles', arguments: '{}'
        } }] } }] });
      }) as typeof fetch);
    const result = await new Harness(store, registry, root).runNext(project.id,
      { privacy: 'local-only', workspaceRoot: root }, () => {});
    assert.equal(calls, 1);
    assert.equal(result?.state, 'blocked');
    assert.match(result?.evidence ?? '', /TASK_PLAN_MODEL_CALL_BUDGET/);
    assert.equal(store.getTaskPlanReadiness(project.id, task.id)?.readiness.get('list'), 'failed');
  } finally { store.close(); rmSync(root, { recursive: true, force: true }); }
});

test('planned provider-attempt budget counts retries and blocks before route fallback exceeds the limit', async () => {
  const store = new Store(':memory:');
  try {
    const project = store.createProject('Provider attempt budget');
    const task = store.createTask(project.id, 'Try the available providers');
    store.saveTaskPlan(project.id, task.id, 0, { steps: [
      { id: 'infer', objective: 'Get a provider response', acceptance: 'A provider responds', dependsOn: [], budget: { maxModelCalls: 2 } }
    ] });
    const providers = [
      { id: 'local-primary', kind: 'local' as const, baseUrl: 'http://127.0.0.1:11411/v1' },
      { id: 'local-secondary', kind: 'local' as const, baseUrl: 'http://127.0.0.1:11412/v1' }
    ];
    const attempts: string[] = [];
    const registry = new ModelRegistry(providers, (async (input: string | URL | Request) => {
      const url = new URL(String(input));
      const provider = providers.find(candidate => new URL(candidate.baseUrl).port === url.port)!;
      if (url.pathname.endsWith('/models')) return Response.json({ data: [{ id: `${provider.id}-model`, capabilities: ['chat', 'tools'] }] });
      attempts.push(provider.id);
      if (provider.id === 'local-primary') return new Response('temporarily unavailable', { status: 503 });
      return Response.json({ choices: [{ message: { tool_calls: [{ type: 'function', function: {
        name: 'task_recordCompletion', arguments: JSON.stringify({ evidence: 'secondary provider succeeded' })
      } }] } }] });
    }) as typeof fetch);

    const result = await new Harness(store, registry).runNext(project.id, { privacy: 'local-only' }, () => {});
    assert.deepEqual(attempts, ['local-primary', 'local-primary'],
      'the retry consumes the second provider attempt and the fallback must not be sent');
    assert.equal(result?.state, 'blocked');
    assert.match(result?.evidence ?? '', /TASK_PLAN_MODEL_CALL_BUDGET/);
    assert.equal(store.getTaskPlanReadiness(project.id, task.id)?.readiness.get('infer'), 'failed');
  } finally { store.close(); }
});

test('planned provider-attempt budget counts a successful fallback within its limit', async () => {
  const store = new Store(':memory:');
  try {
    const project = store.createProject('Provider fallback budget');
    const task = store.createTask(project.id, 'Use a fallback provider');
    store.saveTaskPlan(project.id, task.id, 0, { steps: [
      { id: 'infer', objective: 'Get a provider response', acceptance: 'A provider responds', dependsOn: [], budget: { maxModelCalls: 2 } }
    ] });
    const providers = [
      { id: 'local-primary', kind: 'local' as const, baseUrl: 'http://127.0.0.1:11411/v1' },
      { id: 'local-secondary', kind: 'local' as const, baseUrl: 'http://127.0.0.1:11412/v1' }
    ];
    const attempts: string[] = [];
    const registry = new ModelRegistry(providers, (async (input: string | URL | Request) => {
      const url = new URL(String(input));
      const provider = providers.find(candidate => new URL(candidate.baseUrl).port === url.port)!;
      if (url.pathname.endsWith('/models')) return Response.json({ data: [{ id: `${provider.id}-model`, capabilities: ['chat', 'tools'] }] });
      attempts.push(provider.id);
      if (provider.id === 'local-primary') return new Response('authentication rejected', { status: 401 });
      return Response.json({ choices: [{ message: { tool_calls: [{ type: 'function', function: {
        name: 'task_recordCompletion', arguments: JSON.stringify({ evidence: 'fallback provider succeeded' })
      } }] } }] });
    }) as typeof fetch);

    const result = await new Harness(store, registry).runNext(project.id, { privacy: 'local-only' }, () => {});
    assert.deepEqual(attempts, ['local-primary', 'local-secondary']);
    assert.equal(result?.state, 'verifying');
    assert.equal(store.getTaskPlanReadiness(project.id, task.id)?.readiness.get('infer'), 'completed');
  } finally { store.close(); }
});

test('planned tool-call budget stops dispatch before a second tool invocation', async () => {
  const root = mkdtempSync(join(tmpdir(), 'echa-plan-tool-budget-'));
  const store = new Store(':memory:');
  try {
    const project = store.createProject('Tool budget');
    const task = store.createTask(project.id, 'List the project');
    store.saveTaskPlan(project.id, task.id, 0, { steps: [
      { id: 'list', objective: 'List files', acceptance: 'List returned', dependsOn: [], budget: { maxToolCalls: 1 } }
    ] });
    const call = { type: 'function', function: { name: 'workspace_listFiles', arguments: '{}' } };
    const registry = new ModelRegistry([{ id: 'local', kind: 'local', baseUrl: 'http://127.0.0.1:11411/v1' }],
      (async (input: string | URL | Request) => String(input).endsWith('/models')
        ? Response.json({ data: [{ id: 'local-model', capabilities: ['chat', 'tools'] }] })
        : Response.json({ choices: [{ message: { tool_calls: [call, call] } }] })) as typeof fetch);
    const result = await new Harness(store, registry, root).runNext(project.id,
      { privacy: 'local-only', workspaceRoot: root }, () => {});
    assert.equal(result?.state, 'blocked');
    assert.match(result?.evidence ?? '', /TASK_PLAN_TOOL_BUDGET/);
    assert.equal(store.events(project.id).filter(event => event.type === 'tool.finished').length, 1);
  } finally { store.close(); rmSync(root, { recursive: true, force: true }); }
});

test('planned time budget cancels slow inference without marking completion', { timeout: 7_000 }, async () => {
  const store = new Store(':memory:');
  try {
    const project = store.createProject('Time budget');
    const task = store.createTask(project.id, 'Wait for a slow model');
    store.saveTaskPlan(project.id, task.id, 0, { steps: [
      { id: 'slow', objective: 'Wait', acceptance: 'Model responds', dependsOn: [], budget: { timeoutMs: 1000 } }
    ] });
    const registry = new ModelRegistry([{ id: 'local', kind: 'local', baseUrl: 'http://127.0.0.1:11411/v1' }],
      (async (input: string | URL | Request, init?: RequestInit) => {
        if (String(input).endsWith('/models')) return Response.json({ data: [{ id: 'local-model', capabilities: ['chat', 'tools'] }] });
        return await new Promise<Response>((_resolve, reject) =>
          init?.signal?.addEventListener('abort', () => reject(init.signal?.reason), { once: true }));
      }) as typeof fetch);
    const events: string[] = [];
    const result = await new Harness(store, registry).runNext(project.id, { privacy: 'local-only' }, event => events.push(event.type));
    assert.equal(result?.state, 'blocked');
    assert.match(result?.evidence ?? '', /time budget expired/i);
    assert.equal(events.at(-1), 'task.blocked');
    assert.equal(store.getTaskPlanReadiness(project.id, task.id)?.readiness.get('slow'), 'failed');
  } finally { store.close(); }
});

test('planned time budget rearms when moving to a dependent step', { timeout: 30_000 }, async () => {
  const store = new Store(':memory:');
  try {
    const project = store.createProject('Budget rearm');
    const task = store.createTask(project.id, 'Complete two steps');
    store.saveTaskPlan(project.id, task.id, 0, { steps: [
      { id: 'first', objective: 'First', acceptance: 'Reported', dependsOn: [], budget: { timeoutMs: 6000 } },
      { id: 'second', objective: 'Second', acceptance: 'Reported', dependsOn: ['first'], budget: { timeoutMs: 6000 } }
    ] });
    let requests = 0;
    const registry = new ModelRegistry([{ id: 'local', kind: 'local', baseUrl: 'http://127.0.0.1:11411/v1' }],
      (async (input: string | URL | Request) => {
        if (String(input).endsWith('/models')) return Response.json({ data: [{ id: 'local-model', capabilities: ['chat', 'tools'] }] });
        requests++;
        await new Promise(resolve => setTimeout(resolve, 3200));
        return Response.json({ choices: [{ message: { tool_calls: [{ type: 'function', function: {
          name: 'task_recordCompletion', arguments: JSON.stringify({ evidence: `Step ${requests}` })
        } }] } }] });
      }) as typeof fetch);
    const result = await new Harness(store, registry).runNext(project.id, { privacy: 'local-only' }, () => {});
    assert.equal(result?.state, 'verifying', result?.evidence);
    assert.equal(requests, 2);
  } finally { store.close(); }
});

test('user cancellation remains cancelled before the planned time budget expires', { timeout: 15_000 }, async () => {
  const store = new Store(':memory:');
  try {
    const project = store.createProject('Budget cancellation');
    const task = store.createTask(project.id, 'Wait for a model');
    store.saveTaskPlan(project.id, task.id, 0, { steps: [
      { id: 'wait', objective: 'Wait', acceptance: 'Respond', dependsOn: [], budget: { timeoutMs: 5000 } }
    ] });
    const cancel = new AbortController();
    let started!: () => void;
    const invoked = new Promise<void>(resolve => { started = resolve; });
    const registry = new ModelRegistry([{ id: 'local', kind: 'local', baseUrl: 'http://127.0.0.1:11411/v1' }],
      (async (input: string | URL | Request, init?: RequestInit) => {
        if (String(input).endsWith('/models')) return Response.json({ data: [{ id: 'local-model', capabilities: ['chat', 'tools'] }] });
        started();
        if (init?.signal?.aborted) throw init.signal.reason;
        return await new Promise<Response>((_resolve, reject) =>
          init?.signal?.addEventListener('abort', () => reject(init.signal?.reason), { once: true }));
      }) as typeof fetch);
    const run = new Harness(store, registry).runNext(project.id, { privacy: 'local-only', signal: cancel.signal }, () => {});
    await invoked;
    cancel.abort(new Error('USER_CANCELLED'));
    const result = await run;
    assert.equal(result?.state, 'cancelled');
    assert.equal(store.getTaskPlanReadiness(project.id, task.id)?.readiness.get('wait'), 'cancelled');
  } finally { store.close(); }
});

test('harness stops a live inference request after its durable lease is lost', { timeout: 20_000 }, async () => {
  const store = new Store(':memory:');
  try {
    const project = store.createProject('Lease loss');
    const task = store.createTask(project.id, 'Wait for a provider');
    let started!: () => void;
    const invoked = new Promise<void>(resolve => { started = resolve; });
    const registry = new ModelRegistry([{ id: 'local', kind: 'local', baseUrl: 'http://127.0.0.1:11411/v1' }],
      (async (input: string | URL | Request, init?: RequestInit) => {
        if (String(input).endsWith('/models')) return Response.json({ data: [{ id: 'local-model', capabilities: ['chat', 'tools'] }] });
        started();
        return await new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(init.signal?.reason), { once: true });
        });
      }) as typeof fetch);
    const run = new Harness(store, registry).runNext(project.id, { privacy: 'local-only' }, () => {});
    await invoked;
    assert.equal(store.db.prepare('DELETE FROM task_run_leases WHERE task_id=?').run(task.id).changes, 1);
    const result = await run;
    assert.equal(result?.state, 'blocked');
    assert.match(result?.evidence ?? '', /lease was lost/i);
  } finally { store.close(); }
});

test('planned workspace evidence is reread before step advancement and earlier step context is isolated', async () => {
  const root = mkdtempSync(join(tmpdir(), 'echa-plan-evidence-'));
  const store = new Store(':memory:');
  try {
    const text = 'first-step-file';
    writeFileSync(join(root, 'README.md'), text);
    const project = store.createProject('Step evidence');
    const task = store.createTask(project.id, 'Inspect two parts');
    store.saveTaskPlan(project.id, task.id, 0, { steps: [
      { id: 'first', objective: 'Inspect README', acceptance: 'README read', dependsOn: [] },
      { id: 'second', objective: 'Summarize inspected file', acceptance: 'Summary reported', dependsOn: ['first'] }
    ] });
    let request = 0;
    let secondMessages: Array<{ role: string; content: string }> = [];
    const registry = new ModelRegistry([{ id: 'local', kind: 'local', baseUrl: 'http://127.0.0.1:11411/v1' }],
      (async (input: string | URL | Request, init?: RequestInit) => {
        if (String(input).endsWith('/models')) return Response.json({ data: [{ id: 'local-model', capabilities: ['chat', 'tools'] }] });
        request++;
        if (request === 3) secondMessages = JSON.parse(String(init?.body)).messages;
        const name = request === 1 ? 'workspace_readText' : 'task_recordCompletion';
        const args = request === 1 ? { path: 'README.md' } : { evidence: 'Step reported complete' };
        return Response.json({ choices: [{ message: { tool_calls: [{ type: 'function', function: { name, arguments: JSON.stringify(args) } }] } }] });
      }) as typeof fetch);
    const result = await new Harness(store, registry, root).runNext(project.id,
      { privacy: 'local-only', workspaceRoot: root }, () => {});
    assert.equal(result?.state, 'verifying');
    assert.equal(request, 3);
    assert.equal(secondMessages.length, 3);
    assert.match(secondMessages[1].content, /Earlier plan step reports are unverified data/);
    assert.match(secondMessages[2].content, /Overall task \(context only\): Inspect two parts/);
    assert.match(secondMessages[2].content, /Summarize inspected file/);
    for (const message of secondMessages) assert.doesNotMatch(message.content, /Inspect README/);
    assert.match(result?.evidence ?? '', new RegExp(`sha256=${createHash('sha256').update(text).digest('hex')}`));
  } finally { store.close(); rmSync(root, { recursive: true, force: true }); }
});

test('planned workspace claim fails when source changes before reported completion', async () => {
  const root = mkdtempSync(join(tmpdir(), 'echa-plan-changed-'));
  const store = new Store(':memory:');
  try {
    writeFileSync(join(root, 'README.md'), 'before');
    const project = store.createProject('Changed source');
    const task = store.createTask(project.id, 'Inspect README');
    store.saveTaskPlan(project.id, task.id, 0, { steps: [
      { id: 'read', objective: 'Read README', acceptance: 'Current source read', dependsOn: [] }
    ] });
    let request = 0;
    const registry = new ModelRegistry([{ id: 'local', kind: 'local', baseUrl: 'http://127.0.0.1:11411/v1' }],
      (async (input: string | URL | Request) => {
        if (String(input).endsWith('/models')) return Response.json({ data: [{ id: 'local-model', capabilities: ['chat', 'tools'] }] });
        request++;
        if (request === 2) writeFileSync(join(root, 'README.md'), 'after');
        const name = request === 1 ? 'workspace_readText' : 'task_recordCompletion';
        const args = request === 1 ? { path: 'README.md' } : { evidence: 'Done' };
        return Response.json({ choices: [{ message: { tool_calls: [{ type: 'function', function: { name, arguments: JSON.stringify(args) } }] } }] });
      }) as typeof fetch);
    const result = await new Harness(store, registry, root).runNext(project.id,
      { privacy: 'local-only', workspaceRoot: root }, () => {});
    assert.equal(result?.state, 'failed');
    assert.equal(store.getTaskPlanReadiness(project.id, task.id)?.readiness.get('read'), 'failed');
    assert.match(result?.evidence ?? '', /TASK_PLAN_STEP_EVIDENCE_CHANGED/);
  } finally { store.close(); rmSync(root, { recursive: true, force: true }); }
});

test('planned harness fails a claimed step when the provider cannot proceed', async () => {
  const store = new Store(':memory:');
  try {
    const project = store.createProject('Plan failure');
    const task = store.createTask(project.id, 'Inspect one part');
    store.saveTaskPlan(project.id, task.id, 0, { steps: [
      { id: 'first', objective: 'Inspect part', acceptance: 'Part inspected', dependsOn: [] }
    ] });
    const registry = new ModelRegistry([{ id: 'local', kind: 'local', baseUrl: 'http://127.0.0.1:11411/v1' }],
      (async (input: string | URL | Request) => String(input).endsWith('/models')
        ? Response.json({ data: [{ id: 'local-model', capabilities: ['chat', 'tools'] }] })
        : Response.json({ choices: [{ message: { content: 'No available capability.' } }] })) as typeof fetch);
    const result = await new Harness(store, registry).runNext(project.id, { privacy: 'local-only' }, () => {});
    assert.equal(result?.state, 'blocked');
    assert.equal(store.getTaskPlanReadiness(project.id, task.id)?.readiness.get('first'), 'failed');
  } finally { store.close(); }
});

test('planned harness rejects completion before later tool calls', async () => {
  const store = new Store(':memory:');
  try {
    const project = store.createProject('Completion order');
    const task = store.createTask(project.id, 'Inspect one part');
    store.saveTaskPlan(project.id, task.id, 0, { steps: [
      { id: 'first', objective: 'Inspect part', acceptance: 'Part inspected', dependsOn: [] }
    ] });
    const registry = new ModelRegistry([{ id: 'local', kind: 'local', baseUrl: 'http://127.0.0.1:11411/v1' }],
      (async (input: string | URL | Request) => String(input).endsWith('/models')
        ? Response.json({ data: [{ id: 'local-model', capabilities: ['chat', 'tools'] }] })
        : Response.json({ choices: [{ message: { tool_calls: [
          { type: 'function', function: { name: 'task_recordCompletion', arguments: '{"evidence":"premature"}' } },
          { type: 'function', function: { name: 'workspace_readText', arguments: '{"path":"README.md"}' } }
        ] } }] })) as typeof fetch);
    const result = await new Harness(store, registry).runNext(project.id, { privacy: 'local-only' }, () => {});
    assert.equal(result?.state, 'failed');
    assert.equal(store.getTaskPlanReadiness(project.id, task.id)?.readiness.get('first'), 'failed');
  } finally { store.close(); }
});

test('harness rejects arbitrary model tool calls and leaves no false success', async () => {
  const store = new Store(':memory:');
  try {
    const project = store.createProject('Agent project');
    const task = store.createTask(project.id, 'Read secrets');
    const registry = new ModelRegistry([{ id: 'local', kind: 'local', baseUrl: 'http://127.0.0.1:11411/v1' }],
      (async (input: string | URL | Request) => String(input).endsWith('/models')
        ? Response.json({ data: [{ id: 'local-model', capabilities: ['chat', 'tools'] }] })
        : Response.json({ choices: [{ message: { tool_calls: [{ type: 'function', function: { name: 'terminal.run', arguments: '{"command":"leak"}' } }] } }] })) as typeof fetch);
    const harness = new Harness(store, registry);
    const result = await harness.runNext(project.id, { privacy: 'local-only' }, () => {});
    assert.equal(result?.state, 'failed');
    assert.notEqual(result?.state, 'completed');
    assert.equal(store.events(project.id).filter(event => event.type === 'tool.claimed').length, 0);
    assert.equal(harness.cancel(task.id), false);
  } finally { store.close(); }
});

test('task run route requires auth and executes one queued task', async () => {
  const store = new Store(':memory:');
  try {
    const project = store.createProject('API task');
    store.createTask(project.id, 'Task objective');
    const registry = new ModelRegistry([{ id: 'local', kind: 'local', baseUrl: 'http://127.0.0.1:11411/v1' }],
      (async (input: string | URL | Request) => String(input).endsWith('/models')
        ? Response.json({ data: [{ id: 'local-model', capabilities: ['chat', 'tools'] }] })
        : Response.json({ choices: [{ message: { content: 'No executable tools are available for this objective.' } }] })) as typeof fetch);
    const app = createApi(store, token, registry, undefined, new Harness(store, registry));
    assert.equal((await app.request(`/v1/projects/${project.id}/tasks/run-next`, { method: 'POST' })).status, 401);
    const response = await app.request(`/v1/projects/${project.id}/tasks/run-next`, {
      method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ privacy: 'local-only' })
    });
    assert.equal(response.status, 200);
    assert.equal((await response.json() as { state: string }).state, 'blocked');
  } finally { store.close(); }
});

test('browser task route rejects cloud and remote access, and reports missing local browser without claiming the task', async () => {
  const store = new Store(':memory:');
  try {
    const project = store.createProject('Browser permission checks');
    const task = store.createTask(project.id, 'Inspect a local test page');
    const registry = new ModelRegistry([], fetch);
    const app = createApi(store, token, registry, undefined, new Harness(store, registry));
    const request = (body: Record<string, unknown>) => app.request(`/v1/projects/${project.id}/tasks/run-next`, {
      method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify(body)
    });
    const remote = await request({ privacy: 'local-only', taskId: task.id, browserUrl: 'https://example.com/' });
    assert.equal(remote.status, 400);
    assert.deepEqual(await remote.json(), { error: 'BROWSER_URL_NOT_ALLOWED' });
    const cloud = await request({ privacy: 'cloud-assisted', taskId: task.id, browserUrl: 'http://127.0.0.1:3000/' });
    assert.equal(cloud.status, 400);
    assert.deepEqual(await cloud.json(), { error: 'BROWSER_RUN_SCOPE_INVALID' });
    const unavailable = await request({ privacy: 'local-only', taskId: task.id, browserUrl: 'http://127.0.0.1:3000/' });
    assert.equal(unavailable.status, 503);
    assert.deepEqual(await unavailable.json(), { error: 'BROWSER_UNAVAILABLE' });
    const screenshotConsentWithoutUrl = await request({ privacy: 'local-only', taskId: task.id, browserScreenshotConsent: true });
    assert.equal(screenshotConsentWithoutUrl.status, 400);
    assert.deepEqual(await screenshotConsentWithoutUrl.json(), { error: 'BROWSER_SCREENSHOT_REQUIRES_URL' });
    const invalidScreenshotConsent = await request({ privacy: 'local-only', taskId: task.id, browserUrl: 'http://127.0.0.1:3000/', browserScreenshotConsent: 'yes' });
    assert.equal(invalidScreenshotConsent.status, 400);
    assert.deepEqual(await invalidScreenshotConsent.json(), { error: 'INVALID_BROWSER_SCREENSHOT_CONSENT' });
    const remoteScreenshotConsent = await request({ privacy: 'local-only', taskId: task.id, browserUrl: 'https://example.com/', browserScreenshotConsent: true });
    assert.equal(remoteScreenshotConsent.status, 400);
    assert.deepEqual(await remoteScreenshotConsent.json(), { error: 'BROWSER_URL_NOT_ALLOWED' });
    const malformedAction = await request({ privacy: 'local-only', taskId: task.id, browserUrl: 'http://127.0.0.1:3000/',
      browserAction: { kind: 'submit-form', formId: 'lookup;body', fieldName: 'query', value: 'x', submitButtonId: 'submit', destinationUrl: 'http://127.0.0.1:3000/submit' } });
    assert.equal(malformedAction.status, 400);
    assert.deepEqual(await malformedAction.json(), { error: 'INVALID_BROWSER_ACTION' });
    const actionWithoutPage = await request({ privacy: 'local-only', taskId: task.id,
      browserAction: { kind: 'submit-form', formId: 'lookup', fieldName: 'query', value: 'x', submitButtonId: 'submit', destinationUrl: 'http://127.0.0.1:3000/submit' } });
    assert.equal(actionWithoutPage.status, 400);
    assert.deepEqual(await actionWithoutPage.json(), { error: 'BROWSER_ACTION_REQUIRES_URL' });
    const crossOriginDestination = await request({ privacy: 'local-only', taskId: task.id, browserUrl: 'http://127.0.0.1:3000/',
      browserAction: { kind: 'submit-form', formId: 'lookup', fieldName: 'query', value: 'x', submitButtonId: 'submit', destinationUrl: 'https://example.com/collect' } });
    assert.equal(crossOriginDestination.status, 400);
    assert.deepEqual(await crossOriginDestination.json(), { error: 'BROWSER_DESTINATION_NOT_ALLOWED' });
    const invalidLink = await request({ privacy: 'local-only', taskId: task.id, browserUrl: 'http://127.0.0.1:3000/',
      browserAction: { kind: 'navigate-link', anchorId: 'not a valid id', destinationUrl: 'http://127.0.0.1:3000/results' } });
    assert.equal(invalidLink.status, 400);
    assert.deepEqual(await invalidLink.json(), { error: 'INVALID_BROWSER_ACTION' });
    const crossOriginLink = await request({ privacy: 'local-only', taskId: task.id, browserUrl: 'http://127.0.0.1:3000/',
      browserAction: { kind: 'navigate-link', anchorId: 'results-link', destinationUrl: 'http://127.0.0.1:3001/results' } });
    assert.equal(crossOriginLink.status, 400);
    assert.deepEqual(await crossOriginLink.json(), { error: 'BROWSER_DESTINATION_NOT_ALLOWED' });
    assert.equal(store.getTask(project.id, task.id)?.state, 'queued');
    assert.equal(store.events(project.id).some(event => event.type.startsWith('browser.')), false);
  } finally { store.close(); }
});

test('store resolves relative database filename beneath configured directory', () => {
  const directory = mkdtempSync(join(tmpdir(), 'echa-store-path-'));
  try {
    const store = new Store(join(directory, 'nested', 'store.db'));
    assert.equal(store.db.prepare('PRAGMA user_version').get() && store.listProjects().length, 0);
    store.close();
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

test('independent verifier completes only when recorded file hash still matches', async () => {
  const root = mkdtempSync(join(tmpdir(), 'echa-harness-verifier-'));
  const store = new Store(':memory:');
  try {
    const body = 'verified source content';
    writeFileSync(join(root, 'README.md'), body);
    const project = store.createProject('Verify');
    store.createTask(project.id, 'Inspect README');
    const sha256 = createHash('sha256').update(body).digest('hex');
    let requestNumber = 0;
    const registry = new ModelRegistry([{ id: 'local', kind: 'local', baseUrl: 'http://127.0.0.1:11411/v1' }],
      (async (input: string | URL | Request) => {
        if (String(input).endsWith('/models')) return Response.json({ data: [{ id: 'local-model', capabilities: ['chat', 'tools'] }] });
        requestNumber++;
        const functionCall = requestNumber === 1
          ? { name: 'workspace_readText', arguments: '{"path":"README.md"}' }
          : { name: 'task_recordCompletion', arguments: '{"evidence":"README inspected"}' };
        return Response.json({ choices: [{ message: { tool_calls: [{ type: 'function', function: functionCall }] } }] });
      }) as typeof fetch);
    const harness = new Harness(store, registry, root);
    const verifying = await harness.runNext(project.id, { privacy: 'local-only', workspaceRoot: root }, () => {});
    assert.equal(verifying?.state, 'verifying');
    assert.match(verifying?.evidence ?? '', new RegExp(`workspace\\.readText README\\.md sha256=${sha256}`));
    const result = await harness.verify(project.id, verifying!.id, 'README inspected', [{ kind: 'workspace.readText', path: 'README.md', sha256 }]);
    assert.equal(result.state, 'completed');
    assert.match(result.evidence ?? '', /^verified:/);
  } finally { store.close(); rmSync(root, { recursive: true, force: true }); }
});

test('task API confines workspace roots and refuses completion without matching read evidence', async () => {
  const parent = mkdtempSync(join(tmpdir(), 'echa-root-guard-'));
  const allowed = join(parent, 'allowed'); const outside = join(parent, 'outside');
  const fs = await import('node:fs/promises'); await fs.mkdir(allowed); await fs.mkdir(outside);
  const store = new Store(':memory:');
  try {
    process.env.ECHA_WORKSPACE_ROOT = allowed;
    const project = store.createProject('Root guard'); const task = store.createTask(project.id, 'inspect');
    const registry = new ModelRegistry([{ id: 'local', kind: 'local', baseUrl: 'http://127.0.0.1:11411/v1' }],
      (async (input: string | URL | Request) => String(input).endsWith('/models')
        ? Response.json({ data: [{ id: 'local-model', capabilities: ['chat', 'tools'] }] })
        : Response.json({ choices: [{ message: { tool_calls: [{ type: 'function', function: { name: 'task_recordCompletion', arguments: '{"evidence":"read done"}' } }] } }] })) as typeof fetch);
    const harness = new Harness(store, registry, parent);
    const app = createApi(store, token, registry, undefined, harness);
    const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
    const escape = await app.request(`/v1/projects/${project.id}/tasks/run-next`, { method: 'POST', headers, body: JSON.stringify({ privacy: 'local-only', workspaceRoot: outside }) });
    assert.equal(escape.status, 403);
    const run = await app.request(`/v1/projects/${project.id}/tasks/run-next`, { method: 'POST', headers, body: JSON.stringify({ privacy: 'local-only', workspaceRoot: allowed }) });
    assert.equal(run.status, 200);
    const taskResult = await run.json() as { id: string; state: string };
    assert.equal(taskResult.state, 'verifying');
    const verify = await app.request(`/v1/projects/${project.id}/tasks/${taskResult.id}/verify`, { method: 'POST', headers, body: JSON.stringify({ evidence: 'I checked the workspace', claims: [] }) });
    assert.equal((await verify.json() as { state: string }).state, 'blocked');
    assert.equal(store.getTask(project.id, task.id)?.state, 'blocked');
  } finally { delete process.env.ECHA_WORKSPACE_ROOT; store.close(); rmSync(parent, { recursive: true, force: true }); }
});

test('patch proposal API exposes a reviewable diff and approval binds exact replacement without applying it', { skip: !nativeWorkspaceAddon }, async () => {
  const root = mkdtempSync(join(tmpdir(), 'echa-patch-review-'));
  writeFileSync(join(root, 'README.md'), 'old content');
  const store = new Store(':memory:');
  try {
    process.env.ECHA_WORKSPACE_ROOT = root;
    const project = store.createProject('Patch review'); const task = store.createTask(project.id, 'Review proposal');
    store.transitionTask(project.id, task.id, 0, 'running');
    const identity = await captureWorkspaceDirectoryIdentity(root);
    assert.ok(identity);
    store.setTaskWorkspaceIdentity(project.id, task.id, identity);
    const registry = new ModelRegistry([]); const app = createApi(store, token, registry, undefined,
      new Harness(store, registry, root, undefined, undefined, nativeWorkspaceAddon));
    const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
    const proposed = await app.request(`/v1/projects/${project.id}/tasks/${task.id}/workspace/patch-proposals`, { method: 'POST', headers,
      body: JSON.stringify({ path: 'README.md', originalSha256: createHash('sha256').update('old content').digest('hex'), content: 'new content' }) });
    assert.equal(proposed.status, 201);
    const proposal = await proposed.json() as { id: string };
    const preview = await app.request(`/v1/projects/${project.id}/patch-proposals/${proposal.id}`, { headers });
    assert.equal(preview.status, 200);
    const value = await preview.json() as { oldContent: string; newContent: string; path: string };
    assert.equal(value.oldContent, 'old content'); assert.equal(value.newContent, 'new content'); assert.equal(value.path, 'README.md');
    const approved = await app.request(`/v1/projects/${project.id}/patch-proposals/${proposal.id}/approve`, { method: 'POST', headers });
    assert.equal(approved.status, 201);
    assert.equal(readFileSync(join(root, 'README.md'), 'utf8'), 'old content');
    assert.equal(store.getPatchProposal(project.id, proposal.id)?.state, 'approved');
    const applied = await app.request(`/v1/projects/${project.id}/patch-proposals/${proposal.id}/apply`, { method: 'POST', headers });
    assert.equal(applied.status, 200);
    assert.equal(readFileSync(join(root, 'README.md'), 'utf8'), 'new content');
    const duplicateApply = await app.request(`/v1/projects/${project.id}/patch-proposals/${proposal.id}/apply`, { method: 'POST', headers });
    assert.equal(duplicateApply.status, 409);
    writeFileSync(join(root, 'README.md'), 'user changed after apply');
    const refusedRollback = await app.request(`/v1/projects/${project.id}/patch-proposals/${proposal.id}/rollback`, { method: 'POST', headers });
    assert.equal(refusedRollback.status, 409);
    assert.equal(readFileSync(join(root, 'README.md'), 'utf8'), 'user changed after apply');
    writeFileSync(join(root, 'README.md'), 'new content');
    const rollback = await app.request(`/v1/projects/${project.id}/patch-proposals/${proposal.id}/rollback`, { method: 'POST', headers });
    assert.equal(rollback.status, 200);
    assert.equal(readFileSync(join(root, 'README.md'), 'utf8'), 'old content');
    const duplicateRollback = await app.request(`/v1/projects/${project.id}/patch-proposals/${proposal.id}/rollback`, { method: 'POST', headers });
    assert.equal(duplicateRollback.status, 409);
  } finally { delete process.env.ECHA_WORKSPACE_ROOT; store.close(); rmSync(root, { recursive: true, force: true }); }
});

test('planned read-only steps execute concurrently and then hand off to serial work', { timeout: 90000 }, async () => {
  const root = mkdtempSync(join(tmpdir(), 'echa-parallel-harness-'));
  writeFileSync(join(root, 'a.md'), 'Alpha source');
  writeFileSync(join(root, 'b.md'), 'Beta source');
  const store = new Store(':memory:');
  try {
    const project = store.createProject('Parallel Harness');
    const task = store.createTask(project.id, 'Inspect two sources and summarize');
    store.saveTaskPlan(project.id, task.id, 0, { steps: [
      { id: 'a', objective: 'Read A', acceptance: 'Read A', dependsOn: [], parallelReadOnly: true },
      { id: 'b', objective: 'Read B', acceptance: 'Read B', dependsOn: [], parallelReadOnly: true },
      { id: 'summary', objective: 'Summarize', acceptance: 'Summary reported', dependsOn: ['a', 'b'] }
    ] });
    let inFlight = 0, peak = 0, sequence = 0;
    const turns = new Map<string, number>();
    const registry = new ModelRegistry([{ id: 'local', kind: 'local', baseUrl: 'http://127.0.0.1:11411/v1' }],
      (async (input: string | URL | Request, init?: RequestInit) => {
        if (String(input).endsWith('/models')) return Response.json({ data: [{ id: 'local-model', capabilities: ['chat', 'tools'] }] });
        const body = JSON.parse(String(init?.body)) as { messages: Array<{ role: string; content: string }>; tools: Array<{ function: { name: string } }> };
        const objective = body.messages.map(message => message.content).join('\n');
        const match = /Current plan step (a|b|summary):/u.exec(objective);
        assert.ok(match, objective);
        const id = match[1]!;
        const turn = turns.get(id) ?? 0;
        turns.set(id, turn + 1);
        if (id !== 'summary' && turn === 0) {
          assert.deepEqual(body.tools.map(tool => tool.function.name).sort(), ['task_recordCompletion', 'workspace_listFiles', 'workspace_readText', 'workspace_searchText'].sort());
          inFlight++; peak = Math.max(peak, inFlight);
          await new Promise(resolve => setTimeout(resolve, 80));
          inFlight--;
        }
        const name = id !== 'summary' && turn === 0 ? 'workspace_readText' : 'task_recordCompletion';
        const args = name === 'workspace_readText' ? { path: `${id}.md` } : { evidence: `Reported ${id}` };
        return Response.json({ choices: [{ message: { tool_calls: [{ id: `call-${++sequence}`, type: 'function', function: { name, arguments: JSON.stringify(args) } }] } }] });
      }) as typeof fetch, { admission: new InferenceAdmission({ localConcurrency: 2 }) });
    const result = await new Harness(store, registry, root).runNext(project.id, { privacy: 'local-only', workspaceRoot: root }, () => {});
    assert.equal(result?.state, 'verifying', result?.evidence);
    assert.equal(peak, 2);
    assert.deepEqual([...store.getTaskPlanReadiness(project.id, task.id)!.readiness.values()], ['completed', 'completed', 'completed']);
    assert.match(result?.evidence ?? '', /a\.md/);
    assert.match(result?.evidence ?? '', /b\.md/);
    assert.match(result?.evidence ?? '', /Reported a/);
  } finally { store.close(); rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); }
});

test('parallel plan rejects a forged write and closes sibling claims without changing files', async () => {
  const root = mkdtempSync(join(tmpdir(), 'echa-parallel-denied-'));
  writeFileSync(join(root, 'a.md'), 'Original');
  const store = new Store(':memory:');
  try {
    const project = store.createProject('Parallel denial');
    const task = store.createTask(project.id, 'Inspect sources');
    store.saveTaskPlan(project.id, task.id, 0, { steps: [
      { id: 'a', objective: 'Read A', acceptance: 'Read A', dependsOn: [], parallelReadOnly: true },
      { id: 'b', objective: 'Read B', acceptance: 'Read B', dependsOn: [], parallelReadOnly: true }
    ] });
    const registry = new ModelRegistry([{ id: 'local', kind: 'local', baseUrl: 'http://127.0.0.1:11411/v1' }],
      (async (input: string | URL | Request) => {
        if (String(input).endsWith('/models')) return Response.json({ data: [{ id: 'local-model', capabilities: ['chat', 'tools'] }] });
        return Response.json({ choices: [{ message: { tool_calls: [{ id: 'forged', type: 'function', function: {
          name: 'workspace_proposePatch', arguments: JSON.stringify({ path: 'a.md', content: 'Changed' })
        } }] } }] });
      }) as typeof fetch);
    const result = await new Harness(store, registry, root).runNext(project.id, { privacy: 'local-only', workspaceRoot: root }, () => {});
    assert.equal(result?.state, 'failed');
    const readiness = store.getTaskPlanReadiness(project.id, task.id)!.readiness;
    assert.ok([...readiness.values()].every(state => state === 'failed' || state === 'cancelled'));
    assert.equal(readFileSync(join(root, 'a.md'), 'utf8'), 'Original');
    assert.equal(store.db.prepare('SELECT count(*) AS n FROM patch_proposals WHERE task_id=?').get(task.id)?.n, 0);
  } finally { store.close(); rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); }
});
