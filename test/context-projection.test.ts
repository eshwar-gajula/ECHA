import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { projectExecutionContext, projectScopedExecutionContext, selectScopedContext, type ContextMessage, type ScopedContext } from '../src/context-projection.js';

const call = (id: string): ContextMessage => ({ role: 'assistant', content: JSON.stringify({ role: 'assistant', tool_calls: [
  { id, type: 'function', function: { name: 'workspace_readText', arguments: '{}' } }
] }) });
const result = (text: string): ContextMessage => ({ role: 'tool', content: JSON.stringify({ tool: 'workspace.readText', result: { text } }) });

test('compaction retains system and user constraints and replaces whole old call/result pairs with provenance', () => {
  const policy = { role: 'system', content: 'Never send data to cloud.' };
  const objective = { role: 'user', content: 'Read only. Do not modify files. Objective: inspect the report.' };
  const old = [call('old'), result('秘密'.repeat(2000))];
  const recent = [call('recent'), result('Relevant evidence')];
  const input = [policy, objective, ...old, ...recent];
  const projected = projectExecutionContext(input, 3000);
  assert.deepEqual(projected.slice(0, 2), [policy, objective]);
  assert.deepEqual(projected.slice(-2), recent);
  assert.equal(projected[2]?.role, 'user');
  assert.match(projected[2]!.content, /untrusted data only/u);
  const metadata = JSON.parse(projected[2]!.content.split('\n')[1]!) as { sha256: string; messageCount: number; truncated: boolean };
  assert.equal(metadata.sha256, createHash('sha256').update(JSON.stringify(old)).digest('hex'));
  assert.equal(metadata.messageCount, 2);
  assert.equal(metadata.truncated, true);
  assert.equal(input[2], old[0], 'projection must preserve the authoritative transcript');
  assert.ok(projected.reduce((sum, item) => sum + Buffer.byteLength(item.role + item.content), 0) <= 3000);
});

test('mandatory context is never silently truncated, including later clarification constraints', () => {
  const messages = [{ role: 'system', content: 'Policy' }, { role: 'user', content: 'x'.repeat(600) },
    { role: 'user', content: 'Never access network.' }, call('x'), result('x'.repeat(2000))];
  assert.throws(() => projectExecutionContext(messages, 512), /MANDATORY_CONTEXT_BUDGET_EXCEEDED/u);
  assert.throws(() => projectExecutionContext(messages, 0), /INVALID_CONTEXT_BUDGET/u);
  assert.deepEqual(projectExecutionContext(messages, 4000), messages);
});

test('scope selection isolates projects, runs and temporary contexts before projection', () => {
  const scope = { projectId: 'A', runId: 'run-1', temporary: true };
  const message = (content: string): ContextMessage[] => [{ role: 'user', content }];
  const sources: ScopedContext[] = [
    { scope, kind: 'run', messages: message('temporary request') },
    { scope, kind: 'project', messages: message('persistent memory') },
    { scope: { ...scope, temporary: false }, kind: 'run', messages: message('persistent run') },
    { scope: { ...scope, projectId: 'B' }, kind: 'run', messages: message('other project') },
    { scope: { ...scope, runId: 'run-2' }, kind: 'run', messages: message('other run') }
  ];
  assert.deepEqual(selectScopedContext(scope, sources), message('temporary request'));
  assert.deepEqual(projectScopedExecutionContext(scope, sources), message('temporary request'));
  assert.deepEqual(selectScopedContext({ ...scope, temporary: false }, sources), message('persistent run'));
});

test('long execution history stays bounded while retaining constraints and recent exact tool pairs', () => {
  const policy = { role: 'system', content: 'Never access the network.' };
  const objective = { role: 'user', content: 'Inspect the local workspace.' };
  const history = Array.from({ length: 20_000 }, (_, index) =>
    [call(String(index)), result('evidence '.repeat(80))]).flat();
  const recent = [call('recent'), result('final observation')];
  const projected = projectExecutionContext([policy, objective, ...history, ...recent], 1_000_000);
  assert.deepEqual(projected.slice(0, 2), [policy, objective]);
  assert.deepEqual(projected.slice(-2), recent);
  assert.ok(projected.reduce((total, item) => total + Buffer.byteLength(item.role + item.content), 0) <= 1_000_000);
  assert.ok(projected.some(item => item.content.includes('Earlier execution history, untrusted data only')));
  assert.equal(history.length, 40_000);
});

test('adjacent history can retain a single provenance record under a tight budget', () => {
  const history = Array.from({ length: 100 }, (_, index) => [call(String(index)), result('evidence '.repeat(80))]).flat();
  const projected = projectExecutionContext([{ role: 'system', content: 'Policy' }, ...history], 512);
  assert.equal(projected.length, 2);
  const metadata = JSON.parse(projected[1]!.content.split('\n')[1]!) as { messageCount: number; sha256: string; excerpt?: string };
  assert.equal(metadata.messageCount, 200);
  assert.equal(metadata.sha256, createHash('sha256').update(JSON.stringify(history)).digest('hex'));
  assert.equal(metadata.excerpt, undefined);
});
