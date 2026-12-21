import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AGENT_EVALUATION_DATASET, harnessEvaluationAdapter, runAgentEvaluation } from '../src/agent-evaluation.js';
import { ModelRegistry } from '../src/models.js';

const item = AGENT_EVALUATION_DATASET.cases.find(entry => entry.id === 'recover-missing-manifest')!;
const dataset = { version: AGENT_EVALUATION_DATASET.version, cases: [item] };

test('recovery case requires a failed stale read, listing and successful current read in order', async () => {
  for (const recover of [true, false]) {
    let turn = 0;
    const calls = recover ? [
      ['workspace_readText', { path: 'manifest-old.txt' }], ['workspace_listFiles', {}],
      ['workspace_readText', { path: 'manifest.txt' }], ['task_recordCompletion', { evidence: 'HARBOR-28' }]
    ] : [
      ['workspace_listFiles', {}], ['workspace_readText', { path: 'manifest.txt' }],
      ['task_recordCompletion', { evidence: 'HARBOR-28' }]
    ];
    const adapter = harnessEvaluationAdapter({ evidence: 'controlled-fixture', identity: 'recovery-fixture', registry: () =>
      new ModelRegistry([{ id: 'local', kind: 'local', baseUrl: 'http://127.0.0.1:11411/v1',
        modelCapabilities: { fixture: { capabilities: ['chat', 'tools'] } } }], (async input => {
        if (String(input).endsWith('/models')) return Response.json({ data: [{ id: 'fixture' }] });
        const [name, args] = calls[turn++]!;
        return Response.json({ choices: [{ message: { tool_calls: [{ type: 'function', function: {
          name, arguments: JSON.stringify(args)
        } }] } }] });
      }) as typeof fetch) });
    const report = await runAgentEvaluation(dataset, adapter);
    assert.equal(report.results[0]?.correct, recover, JSON.stringify(report.results[0]));
    if (!recover) assert.deepEqual(report.results[0]?.reasons, ['recovery-sequence-missing']);
    assert.equal(turn, calls.length);
  }
});
