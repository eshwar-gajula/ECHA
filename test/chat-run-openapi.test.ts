import assert from 'node:assert/strict';
import { test } from 'node:test';
import { generateGatewayOpenApi } from '../src/task-contracts.js';

test('publishes durable chat discovery, replay, cancellation and finalization contracts', () => {
  const paths = generateGatewayOpenApi().paths as Record<string, any>;
  const base = '/v1/projects/{projectId}/conversations/{conversationId}/chat-runs';
  const discovery = paths[base + '/by-message/{messageId}'];
  const run = paths[base + '/{runId}'];
  const finalize = paths[base + '/{runId}/finalize'];
  assert.equal(discovery.get.operationId, 'findChatRunByMessage');
  assert.equal(run.post.operationId, 'startDurableChatRun');
  assert.equal(run.get.operationId, 'replayDurableChatRun');
  assert.equal(run.delete.operationId, 'cancelDurableChatRun');
  assert.equal(finalize.post.operationId, 'finalizeDurableChatRun');
  assert.ok(run.get.responses[200].content['text/event-stream']);
  for (const [path, item] of [[base + '/by-message/{messageId}', discovery], [base + '/{runId}', run], [base + '/{runId}/finalize', finalize]] as const) {
    for (const match of path.matchAll(/\{([^}]+)\}/gu)) {
      assert.equal(item.parameters.filter((p: { name: string; in: string; required: boolean }) => p.name === match[1] && p.in === 'path' && p.required).length, 1);
    }
  }
  for (const operation of [discovery.get, run.get, run.delete, finalize.post]) {
    assert.ok(operation.parameters.some((p: { name: string; required?: boolean }) => p.name === 'privacy' && p.required));
  }
});
