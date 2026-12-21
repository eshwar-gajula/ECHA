import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createApi } from '../src/api.js';
import { Harness } from '../src/harness.js';
import { ModelRegistry } from '../src/models.js';
import { Store } from '../src/storage.js';
import { validateTaskPlan } from '../src/task-plan.js';
import { captureWorkspaceDirectoryIdentity } from '../src/workspace-boundary.js';

const content = 'A stable UTF-8 source\n';
const hash = (value: string) => createHash('sha256').update(value).digest('hex');
const check = { kind: 'workspace-file-sha256' as const, path: 'source.txt', sha256: hash(content) };
const step = { id: 'inspect', objective: 'Inspect source', acceptance: 'Source matches the approved digest', dependsOn: [] };

test('file acceptance validates direct public paths, digest and parallel restrictions through the API', async () => {
  const store = new Store(':memory:'), project = store.createProject('Plan checks');
  const task = store.createTask(project.id, 'Inspect');
  const token = randomBytes(32).toString('hex'), app = createApi(store, token);
  const url = `/v1/projects/${project.id}/tasks/${task.id}/plan`;
  const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
  try {
    for (const path of ['/absolute', '../escape', 'a/../b', 'a//b', './source', 'a\\b', 'C:/x', '.env', 'private/key.txt', 'node_modules/a.ts', 'a\0b']) {
      const response = await app.request(url, { method: 'PUT', headers,
        body: JSON.stringify({ revision: 0, steps: [{ ...step, acceptanceCheck: { ...check, path } }] }) });
      assert.equal(response.status, 400, path);
    }
    for (const sha256 of ['', 'f'.repeat(63), 'z'.repeat(64)]) {
      assert.throws(() => validateTaskPlan({ steps: [{ ...step, acceptanceCheck: { ...check, sha256 } }] }));
    }
    assert.equal(validateTaskPlan({ steps: [{ ...step, parallelReadOnly: true, acceptanceCheck: check }] }).length, 1);
    assert.throws(() => validateTaskPlan({ steps: [{ ...step, parallelReadOnly: true,
      acceptanceCheck: { kind: 'tool-succeeded', toolId: 'mcp.read' } }] }), /INVALID_PARALLEL_PLAN_CHECK/);
    const response = await app.request(url, { method: 'PUT', headers,
      body: JSON.stringify({ revision: 0, steps: [{ ...step, parallelReadOnly: true, acceptanceCheck: check }] }) });
    assert.equal(response.status, 200);
    assert.deepEqual((await response.json() as { plan: { steps: Array<{ acceptanceCheck: unknown }> } }).plan.steps[0]?.acceptanceCheck, check);
    assert.deepEqual((await (await app.request(url, { headers })).json() as { plan: { steps: Array<{ acceptanceCheck: unknown }> } }).plan.steps[0]?.acceptanceCheck, check);
  } finally { await app.dispose(); store.close(); }
});

async function runFixture(mode: 'match' | 'missing' | 'wrong-path' | 'wrong-hash' | 'changed', parallelReadOnly = false) {
  const directory = mkdtempSync(join(tmpdir(), 'echa-plan-file-check-')), root = join(directory, 'workspace');
  mkdirSync(root); writeFileSync(join(root, 'source.txt'), content); writeFileSync(join(root, 'other.txt'), content);
  const store = new Store(join(directory, 'state.sqlite'));
  let turns = 0;
  const registry = new ModelRegistry([{ id: 'local', kind: 'local', baseUrl: 'http://127.0.0.1:11411/v1' }],
    (async (input: string | URL | Request) => {
      if (String(input).endsWith('/models')) return Response.json({ data: [{ id: 'model', capabilities: ['chat', 'tools'] }] });
      turns++;
      if (mode === 'changed' && turns === 2) writeFileSync(join(root, 'source.txt'), 'Changed after read');
      const read = turns === 1 && mode !== 'missing';
      return Response.json({ choices: [{ message: { tool_calls: [{ id: `call-${turns}`, type: 'function', function: {
        name: read ? 'workspace_readText' : 'task_recordCompletion',
        arguments: JSON.stringify(read ? { path: mode === 'wrong-path' ? 'other.txt' : 'source.txt' } : { evidence: 'Reported complete' })
      } }] } }] });
    }) as typeof fetch);
  try {
    const project = store.createProject('Plan'), task = store.createTask(project.id, 'Inspect file');
    store.saveTaskPlan(project.id, task.id, 0, { steps: [{ ...step, parallelReadOnly, acceptanceCheck: {
      ...check, sha256: mode === 'wrong-hash' ? '0'.repeat(64) : check.sha256 } }] });
    const result = await new Harness(store, registry, root).runNext(project.id,
      { privacy: 'local-only', workspaceRoot: root, taskId: task.id }, () => {});
    return { state: result?.state, evidence: result?.evidence, readiness: store.getTaskPlanReadiness(project.id, task.id)?.readiness.get('inspect'),
      claims: store.getTaskWorkspaceCompletionClaims(project.id, task.id), turns };
  } finally { registry.dispose(); store.close(); rmSync(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); }
}

test('serial native completion requires a real matching read and independent stable reread', async () => {
  const success = await runFixture('match');
  assert.equal(success.state, 'verifying'); assert.equal(success.readiness, 'completed');
  assert.deepEqual(success.claims, [{ kind: 'workspace.readText', path: check.path, sha256: check.sha256 }]);
  for (const mode of ['missing', 'wrong-path', 'wrong-hash', 'changed'] as const) {
    const result = await runFixture(mode);
    assert.equal(result.state, 'failed', mode); assert.equal(result.readiness, 'failed', mode);
    assert.match(result.evidence ?? '', mode === 'changed' ? /TASK_PLAN_STEP_EVIDENCE_CHANGED/ : /TASK_PLAN_ACCEPTANCE_CHECK_FAILED/, mode);
    assert.deepEqual(result.claims, [], mode);
  }
});

test('parallel native completion requires matching independent reads and rejects changed files', async () => {
  const success = await runFixture('match', true);
  assert.equal(success.state, 'verifying');
  assert.equal(success.readiness, 'completed');
  assert.deepEqual(success.claims, [{ kind: 'workspace.readText', path: check.path, sha256: check.sha256 }]);
  for (const mode of ['missing', 'wrong-path', 'wrong-hash', 'changed'] as const) {
    const result = await runFixture(mode, true);
    assert.equal(result.state, 'failed', mode);
    assert.equal(result.readiness, 'failed', mode);
    assert.match(result.evidence ?? '', mode === 'changed' ? /TASK_PLAN_STEP_EVIDENCE_CHANGED/ : /TASK_PLAN_ACCEPTANCE_CHECK_FAILED/, mode);
    assert.deepEqual(result.claims, [], mode);
  }
});

test('two parallel steps publish their own checked file evidence in one batch', async () => {
  const root = mkdtempSync(join(tmpdir(), 'echa-parallel-file-check-'));
  const store = new Store(':memory:');
  writeFileSync(join(root, 'source.txt'), content);
  writeFileSync(join(root, 'other.txt'), 'Other source\n');
  const registry = new ModelRegistry([{ id: 'local', kind: 'local', baseUrl: 'http://127.0.0.1:11411/v1' }],
    (async (input: string | URL | Request, init?: RequestInit) => {
      if (String(input).endsWith('/models')) return Response.json({ data: [{ id: 'model', capabilities: ['chat', 'tools'] }] });
      const request = input instanceof Request ? input : new Request(input, init);
      const body = await request.json() as { messages: Array<{ role: string; content: string }> };
      const text = body.messages.map(message => message.content).join('\n');
      const path = text.includes('Read other.txt with workspace_readText') ? 'other.txt' : 'source.txt';
      const read = !body.messages.some(message => message.role === 'tool');
      await new Promise(resolve => setTimeout(resolve, 15));
      return Response.json({ choices: [{ message: { tool_calls: [{ id: `call-${path}`, type: 'function', function: {
        name: read ? 'workspace_readText' : 'task_recordCompletion',
        arguments: JSON.stringify(read ? { path } : { evidence: `Reviewed ${path}` })
      } }] } }] });
    }) as typeof fetch);
  try {
    const project = store.createProject('Parallel checks'), task = store.createTask(project.id, 'Inspect both sources');
    store.saveTaskPlan(project.id, task.id, 0, { steps: [
      { ...step, id: 'first', parallelReadOnly: true, acceptanceCheck: check },
      { ...step, id: 'second', parallelReadOnly: true, acceptanceCheck: { ...check, path: 'other.txt', sha256: hash('Other source\n') } }
    ] });
    const result = await new Harness(store, registry, root).runNext(project.id, { privacy: 'local-only', workspaceRoot: root, taskId: task.id }, () => {});
    assert.equal(result?.state, 'verifying', result?.evidence);
    const events = store.events(project.id).filter(event => ['task.plan-step-started', 'task.plan-step-finished'].includes(event.type));
    assert.deepEqual(events.map(event => event.type), ['task.plan-step-started', 'task.plan-step-started', 'task.plan-step-finished', 'task.plan-step-finished']);
    assert.deepEqual(new Set(store.getTaskWorkspaceCompletionClaims(project.id, task.id).map(claim => claim.path)), new Set(['source.txt', 'other.txt']));
  } finally { registry.dispose(); store.close(); rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); }
});

test('reused completed steps cannot bypass the file acceptance check on restart', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'echa-plan-file-reuse-')), root = join(directory, 'workspace');
  mkdirSync(root); writeFileSync(join(root, 'source.txt'), content);
  const store = new Store(join(directory, 'state.sqlite'));
  let calls = 0;
  const registry = new ModelRegistry([{ id: 'local', kind: 'local', baseUrl: 'http://127.0.0.1:11411/v1' }],
    (async () => { calls++; return Response.json({}); }) as typeof fetch);
  try {
    const project = store.createProject('Reuse'), task = store.createTask(project.id, 'Inspect');
    const steps = [{ ...step, acceptanceCheck: check }, { id: 'next', objective: 'Continue', acceptance: 'Continue', dependsOn: ['inspect'] }];
    store.saveTaskPlan(project.id, task.id, 0, { steps });
    const running = store.transitionTask(project.id, task.id, task.revision, 'running');
    store.setTaskWorkspaceIdentity(project.id, task.id, await captureWorkspaceDirectoryIdentity(root));
    const claim = store.claimTaskPlanStep(project.id, task.id, 1, 'inspect');
    // Simulate an old or invalid durable completion lacking the required checked read.
    store.finishTaskPlanStep(project.id, task.id, claim, 'completed', undefined, { text: 'Unverified report', claims: [] });
    store.transitionTask(project.id, task.id, running.revision, 'blocked', 'Retry');
    assert.throws(() => store.saveTaskPlan(project.id, task.id, 1, { steps: [{ ...steps[0], acceptanceCheck: { ...check, sha256: '0'.repeat(64) } }, steps[1]] },
      { reuseCompletedStepIds: ['inspect'] }), /INVALID_PLAN_STEP_REUSE/);
    store.saveTaskPlan(project.id, task.id, 1, { steps }, { reuseCompletedStepIds: ['inspect'] });
    const blocked = store.getTask(project.id, task.id)!;
    const recovering = store.transitionTask(project.id, task.id, blocked.revision, 'recovering');
    store.transitionTask(project.id, task.id, recovering.revision, 'queued');
    const result = await new Harness(store, registry, root).runNext(project.id,
      { privacy: 'local-only', workspaceRoot: root, taskId: task.id }, () => {});
    assert.equal(result?.state, 'failed'); assert.match(result?.evidence ?? '', /TASK_PLAN_ACCEPTANCE_CHECK_FAILED/);
    assert.equal(calls, 0);
  } finally { registry.dispose(); store.close(); rmSync(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); }
});
