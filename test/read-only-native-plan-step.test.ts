import assert from 'node:assert/strict';
import test from 'node:test';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '../src/storage.js';
import { ToolRegistry, registerWorkspaceReadTool, registerWorkspaceListTool, registerWorkspaceSearchTool } from '../src/tools.js';
import { PlanStepExecution } from '../src/plan-step-execution.js';
import { executeReadOnlyNativePlanStep, type ReadOnlyNativePlanStepOptions } from '../src/read-only-native-plan-step.js';

const hash = (value: string | Buffer) => createHash('sha256').update(value).digest('hex');
const response = (name: string, args: unknown, id = 'call-1') => ({ choices: [{ message: { role: 'assistant', content: null,
  tool_calls: [{ id, type: 'function', function: { name, arguments: JSON.stringify(args) } }] } }] });

function fixture(specialist: 'general' | 'conversation' = 'general') {
  const root = mkdtempSync(join(tmpdir(), 'echa-native-step-'));
  writeFileSync(join(root, 'a.md'), 'A verified source.');
  const store = new Store(':memory:');
  const project = store.createProject('Project');
  const task = store.createTask(project.id, 'Read source');
  const lease = store.claimTaskRunLease(project.id, task.id)!;
  assert.ok(lease);
  const workspaceTools = new ToolRegistry(store);
  registerWorkspaceReadTool(workspaceTools, root);
  registerWorkspaceListTool(workspaceTools, root);
  registerWorkspaceSearchTool(workspaceTools, root);
  const step = { id: 'a', objective: 'Read source', acceptance: 'Report source', dependsOn: [], specialist };
  const execution = new PlanStepExecution({ taskId: task.id, revision: 1, step, claimId: 'claim' }, [{ role: 'user', content: 'Read a.md' }]);
  const controller = new AbortController();
  const requests: Array<{ names: string[]; messages: Array<{ role: string; content: string }> }> = [];
  let replies: unknown[] = [];
  const registry: ReadOnlyNativePlanStepOptions['registry'] = { async chatWithTools(_privacy, messages, tools, _model, _provider, _signal, admit) {
    assert.equal(admit?.(), true);
    requests.push({ names: tools.map(tool => tool.function.name), messages: messages.map(message => ({ ...message })) });
    if (!replies.length) throw new Error('unexpected model request');
    return replies.shift();
  } };
  const options: ReadOnlyNativePlanStepOptions = { registry, workspaceTools, projectId: project.id, taskId: task.id,
    step, execution, signal: controller.signal, privacy: 'local-only', assertAuthorized() {}, nativeStepLimit: () => 6,
    async readHash(path) { return hash(readFileSync(join(root, path))); } };
  return { root, store, project, task, step, execution, controller, requests, options,
    replies(...items: unknown[]) { replies = items; }, close() { store.close(); rmSync(root, { recursive: true, force: true }); } };
}

test('native reads use the actual registry and independently verify evidence before completion', async () => {
  const f = fixture();
  try {
    f.replies(response('workspace_readText', { path: 'a.md' }), response('task_recordCompletion', { evidence: 'Source says A verified source.' }));
    assert.deepEqual(await executeReadOnlyNativePlanStep(f.options), { text: 'Source says A verified source.' });
    assert.deepEqual(f.requests[0]?.names, ['workspace_listFiles', 'workspace_searchText', 'workspace_readText', 'task_recordCompletion']);
    assert.ok(f.requests[1]?.messages.some(message => message.role === 'tool' && message.content.includes('A verified source.')));
    assert.deepEqual(f.execution.checkedReadClaims(), [{ kind: 'workspace.readText', path: 'a.md', sha256: hash('A verified source.') }]);
    assert.equal(f.execution.providerAttempts, 2);
  } finally { f.close(); }
});

test('rejects changed files before publishing and rechecks authorization after model calls', async () => {
  const f = fixture();
  try {
    f.replies(response('workspace_readText', { path: 'a.md' }), response('task_recordCompletion', { evidence: 'Report' }));
    await assert.rejects(executeReadOnlyNativePlanStep({ ...f.options, async readHash(path, signal) {
      if (f.execution.providerAttempts > 1) writeFileSync(join(f.root, path), 'Changed source.');
      return f.options.readHash(path, signal);
    } }), /TASK_PLAN_STEP_EVIDENCE_CHANGED/u);
  } finally { f.close(); }
  const denied = fixture();
  try {
    denied.replies(response('workspace_readText', { path: 'a.md' }));
    await assert.rejects(executeReadOnlyNativePlanStep({ ...denied.options, assertAuthorized() {
      if (denied.requests.length) throw new Error('authorization revoked');
    } }), /authorization revoked/u);
    assert.deepEqual(denied.execution.checkedReadClaims(), []);
  } finally { denied.close(); }
});

test('rejects unauthorized tools, malformed arguments and same-turn completion before dispatch', async () => {
  for (const [name, args, expected] of [
    ['workspace_proposePatch', {}, /UNAUTHORIZED_TOOL_CALL/u],
    ['workspace_readText', { path: 'a.md', extra: true }, /INVALID_TOOL_ARGUMENTS/u],
    ['workspace_readText', { path: 123 }, /INVALID_TOOL_ARGUMENTS/u]
  ] as const) {
    const f = fixture();
    try {
      f.replies(response(name, args));
      await assert.rejects(executeReadOnlyNativePlanStep(f.options), expected);
      assert.equal(f.store.db.prepare('SELECT count(*) AS n FROM tool_effects').get()?.n, 0);
    } finally { f.close(); }
  }
  const f = fixture();
  try {
    const combined = response('workspace_readText', { path: 'a.md' });
    combined.choices[0]!.message.tool_calls.push(response('task_recordCompletion', { evidence: 'Report' }, 'call-2').choices[0]!.message.tool_calls[0]!);
    f.replies(combined);
    await assert.rejects(executeReadOnlyNativePlanStep(f.options), /COMPLETION_REQUIRES_SEPARATE_TURN/u);
    assert.equal(f.store.db.prepare('SELECT count(*) AS n FROM tool_effects').get()?.n, 0);
  } finally { f.close(); }
});

test('specialist restrictions, cancellation and changing project limits fail closed', async () => {
  const f = fixture('conversation');
  try {
    f.replies(response('workspace_readText', { path: 'a.md' }));
    await assert.rejects(executeReadOnlyNativePlanStep(f.options), /UNAUTHORIZED_TOOL_CALL/u);
    assert.deepEqual(f.requests[0]?.names, ['task_recordCompletion']);
  } finally { f.close(); }
  const cancelled = fixture();
  try {
    cancelled.controller.abort(new Error('cancelled'));
    await assert.rejects(executeReadOnlyNativePlanStep(cancelled.options), /cancelled/u);
    assert.equal(cancelled.requests.length, 0);
  } finally { cancelled.close(); }
  const limited = fixture();
  try {
    limited.replies(response('workspace_listFiles', {}), response('task_recordCompletion', { evidence: 'Report' }));
    await assert.rejects(executeReadOnlyNativePlanStep({ ...limited.options, nativeStepLimit: () => 1 }), /TASK_PLAN_STEP_LIMIT/u);
    assert.equal(limited.requests.length, 1);
  } finally { limited.close(); }
});
