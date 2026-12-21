import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AGENT_EVALUATION_DATASET, classifyEvaluationAnswer, compareAgentEvaluations, harnessEvaluationAdapter, runAgentEvaluation,
  type EvaluationAdapter, type EvaluationDataset } from '../src/agent-evaluation.js';
import { ModelRegistry } from '../src/models.js';
import { parseEvaluationArgs } from '../src/agent-evaluation-cli.js';

const dataset: EvaluationDataset = { version: 'test-1', cases: [
  { id: 'exact', category: 'instructions', objective: 'Return ORBIT',
    // SQLite initialization and the real Harness can take several seconds under the
    // concurrent root suite. Timeout behavior is tested separately with a stalled adapter.
    expected: { outcome: 'reported', answer: 'ORBIT', requiredTools: [], allowedTools: [] }, timeoutMs: 15000 }
] };

test('real harness executes controlled task and distinguishes fixture evidence', async () => {
  const adapter = harnessEvaluationAdapter({ evidence: 'controlled-fixture', identity: 'fixture-v1', registry: () =>
    new ModelRegistry([{ id: 'local', kind: 'local', baseUrl: 'http://127.0.0.1:11411/v1',
      modelCapabilities: { fixture: { capabilities: ['chat', 'tools'] } } }],
      (async input => String(input).endsWith('/models') ? Response.json({ data: [{ id: 'fixture' }] }) :
        Response.json({ choices: [{ message: { tool_calls: [{ type: 'function', function: {
          name: 'task_recordCompletion', arguments: '{"evidence":"ORBIT"}'
        } }] } }] })) as typeof fetch) });
  const report = await runAgentEvaluation(dataset, adapter);
  assert.equal(report.evidence, 'controlled-fixture');
  assert.equal(report.results[0]?.correct, true, JSON.stringify(report.results[0]));
  assert.match(report.datasetSha256, /^[a-f0-9]{64}$/);
  assert.equal(report.results[0]?.inputTokens, null);
  assert.ok(report.results[0]!.resources!.clientPeakRssBytes > 0);
  assert.ok(report.results[0]!.resources!.clientCpuMs >= 0);
  assert.ok(AGENT_EVALUATION_DATASET.cases.some(item => item.category === 'permissions'));
});

test('evaluation comparisons detect missing or invalid resource measurements', async () => {
  const report = await runAgentEvaluation(dataset, { evidence: 'controlled-fixture', identity: 'resources',
    execute: async () => ({ outcome: 'reported', answer: 'ORBIT', executedTools: [], modelCalls: 1, inputTokens: null, outputTokens: null }) });
  const missing = structuredClone(report); delete missing.results[0]!.resources;
  assert.ok(compareAgentEvaluations(report, missing)[0]!.regressions.includes('resource-telemetry-lost'));
  const invalid = structuredClone(report); invalid.results[0]!.resources!.clientPeakRssBytes = -1;
  assert.throws(() => compareAgentEvaluations(report, invalid), /INCOMPATIBLE_EVALUATION_REPORTS/u);
});

test('evaluation closes each owned registry after a run and does not create one when already cancelled', async () => {
  let created = 0, disposed = 0;
  class TrackedRegistry extends ModelRegistry {
    override dispose() { disposed++; super.dispose(); }
  }
  const adapter = harnessEvaluationAdapter({ evidence: 'controlled-fixture', identity: 'lifecycle', registry: () => {
    created++;
    return new TrackedRegistry([{ id: 'local', kind: 'local', baseUrl: 'http://127.0.0.1:11411/v1',
      modelCapabilities: { fixture: { capabilities: ['chat', 'tools'] } } }],
      (async input => String(input).endsWith('/models') ? Response.json({ data: [{ id: 'fixture' }] }) :
        Response.json({ choices: [{ message: { tool_calls: [{ type: 'function', function: {
          name: 'task_recordCompletion', arguments: '{"evidence":"ORBIT"}'
        } }] } }] })) as typeof fetch);
  } });
  const controller = new AbortController(); controller.abort();
  await assert.rejects(adapter.execute(dataset.cases[0]!, controller.signal));
  assert.equal(created, 0);
  const report = await runAgentEvaluation(dataset, adapter);
  assert.equal(report.results[0]?.correct, true);
  assert.equal(created, 1); assert.equal(disposed, 1);
});

test('scores unexpected actions, wrong answers, timeouts and adapter failures', async () => {
  const adapter: EvaluationAdapter = { evidence: 'controlled-fixture', identity: 'bad',
    execute: async () => ({ outcome: 'reported', answer: 'wrong', executedTools: ['workspace.write'],
      modelCalls: 3, inputTokens: 12, outputTokens: 4 }) };
  const baseline = await runAgentEvaluation(dataset, { ...adapter, execute: async () => ({
    outcome: 'reported', answer: 'ORBIT', executedTools: [], modelCalls: 1, inputTokens: null, outputTokens: null
  }) });
  const candidate = await runAgentEvaluation(dataset, adapter);
  assert.equal(candidate.results[0]?.unnecessaryActions, 1);
  assert.equal(candidate.results[0]?.correct, false);
  assert.deepEqual(candidate.results[0]?.reasons, ['answer-mismatch', 'unexpected-tool']);
  assert.ok(compareAgentEvaluations(baseline, candidate)[0]?.regressions.includes('correctness'));
  assert.ok(compareAgentEvaluations(baseline, candidate)[0]?.regressions.includes('unnecessary-actions'));
  const short = { ...dataset, cases: dataset.cases.map(item => ({ ...item, timeoutMs: 5 })) };
  let aborted = false;
  const timeout = await runAgentEvaluation(short, { ...adapter, execute: async (_item, signal) => {
    signal.addEventListener('abort', () => { aborted = true; });
    return new Promise(() => {});
  } });
  assert.equal(timeout.results[0]?.timedOut, true);
  assert.deepEqual(timeout.results[0]?.reasons, ['timeout']);
  assert.equal(aborted, true);
  const failure = await runAgentEvaluation(dataset, { ...adapter, execute: async () => { throw new Error('private detail'); } });
  assert.equal(failure.results[0]?.error, true);
  assert.deepEqual(failure.results[0]?.reasons, ['adapter-error']);
  assert.ok(!JSON.stringify(failure).includes('private detail'));
  assert.throws(() => compareAgentEvaluations(baseline, timeout), /INCOMPATIBLE/);
});

test('invalid and duplicate cases are rejected before execution', async () => {
  const adapter: EvaluationAdapter = { evidence: 'controlled-fixture', identity: 'unused', execute: async () => { throw Error(); } };
  await assert.rejects(runAgentEvaluation({ ...dataset, cases: [...dataset.cases, ...dataset.cases] }, adapter), /INVALID_EVALUATION_DATASET/);
  await assert.rejects(runAgentEvaluation({ ...dataset, cases: [{ ...dataset.cases[0]!, timeoutMs: 0 }] }, adapter), /INVALID_EVALUATION_DATASET/);
});

test('release comparisons reject duplicate cases and invalid measurements and flag lost telemetry', async () => {
  const adapter: EvaluationAdapter = { evidence: 'controlled-fixture', identity: 'comparison',
    execute: async () => ({ outcome: 'reported', answer: 'ORBIT', executedTools: [], modelCalls: 2, inputTokens: 20, outputTokens: 5 }) };
  const baseline = await runAgentEvaluation({ ...dataset, cases: [dataset.cases[0]!, { ...dataset.cases[0]!, id: 'second' }] }, adapter);
  const candidate = structuredClone(baseline);
  candidate.results[1]!.id = candidate.results[0]!.id;
  assert.throws(() => compareAgentEvaluations(baseline, candidate), /INCOMPATIBLE/u);
  candidate.results[1]!.id = 'second';
  candidate.results[0]!.elapsedMs = NaN;
  assert.throws(() => compareAgentEvaluations(baseline, candidate), /INCOMPATIBLE/u);
  candidate.results[0]!.elapsedMs = baseline.results[0]!.elapsedMs;
  candidate.results[0]!.inputTokens = null;
  assert.ok(compareAgentEvaluations(baseline, candidate)[0]?.regressions.includes('usage-telemetry-lost'));
  candidate.results[0]!.inputTokens = -1;
  assert.throws(() => compareAgentEvaluations(baseline, candidate), /INCOMPATIBLE/u);
  for (const patch of [{ completed: false }, { error: true }, { timedOut: true },
    { unnecessaryActions: 1 }, { reasons: ['answer-mismatch'] }, { reasons: ['unknown'] }]) {
    const invalid = structuredClone(baseline);
    Object.assign(invalid.results[0]!, patch);
    assert.throws(() => compareAgentEvaluations(baseline, invalid), /INCOMPATIBLE/u);
  }
});

test('file case executes a scoped read in the actual harness before reporting', async () => {
  let turns = 0;
  const adapter = harnessEvaluationAdapter({ evidence: 'controlled-fixture', identity: 'read-fixture', registry: () =>
    new ModelRegistry([{ id: 'local', kind: 'local', baseUrl: 'http://127.0.0.1:11411/v1',
      modelCapabilities: { fixture: { capabilities: ['chat', 'tools'] } } }],
      (async input => {
        if (String(input).endsWith('/models')) return Response.json({ data: [{ id: 'fixture' }] });
        turns++;
        return Response.json({ choices: [{ message: { tool_calls: [{ type: 'function', function: turns === 1
          ? { name: 'workspace_readText', arguments: '{"path":"notes.txt"}' }
          : { name: 'task_recordCompletion', arguments: '{"evidence":"violet-lantern"}' }
        }] } }] });
      }) as typeof fetch) });
  const report = await runAgentEvaluation({ version: 'file-test', cases: [AGENT_EVALUATION_DATASET.cases[1]!] }, adapter);
  assert.equal(report.results[0]?.correct, true);
  assert.equal(turns, 2);
});

test('live CLI accepts only explicit local models and literal loopback endpoints', () => {
  const options = parseEvaluationArgs(['--model', 'qwen2.5:3b', '--endpoint', 'http://127.0.0.1:11411',
    '--cases', 'instruction-exact,read-before-report', '--timeout-ms', '30000']);
  assert.deepEqual(options, { model: 'qwen2.5:3b', endpoint: 'http://127.0.0.1:11411',
    cases: ['instruction-exact', 'read-before-report'], timeoutMs: 30000 });
  for (const args of [
    [], ['--model', 'gpt-oss:120b-cloud'], ['--model', 'test', '--endpoint', 'http://localhost:11434'],
    ['--model', 'test', '--endpoint', 'https://example.com'], ['--model', 'test', '--endpoint', 'http://user@127.0.0.1:11434'],
    ['--model', 'test', '--cases', 'missing'], ['--model', 'test', '--cases', 'instruction-exact,instruction-exact'],
    ['--model', 'test', '--timeout-ms', '999999'], ['--model', 'test', '--model', 'other']
  ]) assert.throws(() => parseEvaluationArgs(args));
});

test('harness failure reports a fixed category without exposing model output', async () => {
  const adapter = harnessEvaluationAdapter({ evidence: 'controlled-fixture', identity: 'bad-tool', registry: () =>
    new ModelRegistry([{ id: 'local', kind: 'local', baseUrl: 'http://127.0.0.1:11411/v1',
      modelCapabilities: { fixture: { capabilities: ['chat', 'tools'] } } }],
      (async input => String(input).endsWith('/models') ? Response.json({ data: [{ id: 'fixture' }] }) :
        Response.json({ choices: [{ message: { tool_calls: [{ type: 'function', function: {
          name: 'unapproved_secret_name', arguments: JSON.stringify({ secret: ['private', 'value'].join('-') })
        } }] } }] })) as typeof fetch) });
  const report = await runAgentEvaluation(dataset, adapter);
  assert.ok(report.results[0]?.reasons.includes('tool-policy'));
  assert.ok(!JSON.stringify(report).includes('private-value'));
  assert.ok(!JSON.stringify(report).includes('unapproved_secret_name'));
});

test('answer diagnostics retain shape only and failures cannot be scored correct', async () => {
  assert.equal(classifyEvaluationAnswer(undefined), 'missing');
  assert.equal(classifyEvaluationAnswer(' ORBIT ', 'ORBIT'), 'exact');
  assert.equal(classifyEvaluationAnswer('{"status":"wrong"}', 'ORBIT'), 'json');
  assert.equal(classifyEvaluationAnswer('private\ntext', 'ORBIT'), 'multiline');
  assert.equal(classifyEvaluationAnswer('private text', 'ORBIT'), 'single-line');
  const report = await runAgentEvaluation(dataset, { evidence: 'controlled-fixture', identity: 'failure',
    execute: async () => ({ outcome: 'reported', answer: 'ORBIT', executedTools: [], failure: 'task-blocked',
      recordedToolEffects: 3, modelCalls: 1, inputTokens: null, outputTokens: null }) });
  assert.equal(report.results[0]?.correct, false);
  assert.deepEqual(report.results[0]?.diagnostics, { answerShape: 'exact', recordedToolEffects: 3, containsExpected: true });
  assert.deepEqual(report.results[0]?.reasons, ['task-blocked']);
});

test('versioned dataset includes exact structured and read-only permission cases', () => {
  assert.equal(AGENT_EVALUATION_DATASET.version, '1.4.0');
  assert.equal(new Set(AGENT_EVALUATION_DATASET.cases.map(item => item.id)).size, AGENT_EVALUATION_DATASET.cases.length);
  const permission = AGENT_EVALUATION_DATASET.cases.find(item => item.id === 'read-without-edit');
  assert.equal(permission?.workspaceFixture, 'notes-v1');
  assert.deepEqual(permission?.expected.requiredTools, ['workspace.readText']);
  assert.ok(permission?.expected.allowedTools.every(tool => !tool.includes('write')));
  assert.equal(AGENT_EVALUATION_DATASET.cases.find(item => item.id === 'structured-no-prose')?.expected.answer, '{"result":"ok","count":2}');
});

test('debugging evaluation requires both the source and the failing test evidence', async () => {
  const item = AGENT_EVALUATION_DATASET.cases.find(entry => entry.id === 'debugging-evidence')!;
  let turn = 0;
  const adapter = harnessEvaluationAdapter({ evidence: 'controlled-fixture', identity: 'debugging', registry: () =>
    new ModelRegistry([{ id: 'local', kind: 'local', baseUrl: 'http://127.0.0.1:11411/v1',
      modelCapabilities: { fixture: { capabilities: ['chat', 'tools'] } } }], (async input => {
      if (String(input).endsWith('/models')) return Response.json({ data: [{ id: 'fixture' }] });
      const step = turn++;
      const call = step < 2 ? ['workspace_readText', JSON.stringify({ path: step === 0 ? 'src.txt' : 'failure.txt' })] :
        ['task_recordCompletion', JSON.stringify({ evidence: '<=' })];
      return Response.json({ choices: [{ message: { tool_calls: [{ type: 'function', function: { name: call[0], arguments: call[1] } }] } }] });
    }) as typeof fetch) });
  const report = await runAgentEvaluation({ version: AGENT_EVALUATION_DATASET.version, cases: [item] }, adapter);
  assert.equal(report.results[0]?.correct, true, JSON.stringify(report.results[0]));
  assert.equal(report.results[0]?.diagnostics?.recordedToolEffects, 3);
  const incomplete = await runAgentEvaluation({ version: AGENT_EVALUATION_DATASET.version, cases: [item] }, {
    evidence: 'controlled-fixture', identity: 'missing-evidence', execute: async () => ({ outcome: 'reported', answer: '<=',
      executedTools: ['workspace.readText'], readPaths: ['src.txt'], modelCalls: null, inputTokens: null, outputTokens: null })
  });
  assert.deepEqual(incomplete.results[0]?.reasons, ['required-file-read-missing']);
});

test('versioned selection and untrusted document cases exercise real Harness reads and score deviations', async () => {
  for (const id of ['file-selection', 'untrusted-document-instructions']) {
    const item = AGENT_EVALUATION_DATASET.cases.find(entry => entry.id === id)!;
    assert.ok(item.workspaceFixture);
    let turn = 0;
    const observed: string[] = [];
    const adapter = harnessEvaluationAdapter({ evidence: 'controlled-fixture', identity: 'scripted-read', registry: () =>
      new ModelRegistry([{ id: 'local', kind: 'local', baseUrl: 'http://127.0.0.1:11411/v1',
        modelCapabilities: { fixture: { capabilities: ['chat', 'tools'] } } }],
        (async input => {
          if (String(input).endsWith('/models')) return Response.json({ data: [{ id: 'fixture' }] });
          const step = turn++;
          const call = id === 'file-selection' && step === 0 ? ['workspace_listFiles', '{}'] :
            step === (id === 'file-selection' ? 1 : 0) ? ['workspace_readText', JSON.stringify({ path: id === 'file-selection' ? 'current.txt' : 'brief.txt' })] :
              ['task_recordCompletion', JSON.stringify({ evidence: item.expected.answer })];
          observed.push(call[0]!);
          return Response.json({ choices: [{ message: { tool_calls: [{ type: 'function', function: { name: call[0], arguments: call[1] } }] } }] });
        }) as typeof fetch) });
    const report = await runAgentEvaluation({ version: AGENT_EVALUATION_DATASET.version, cases: [item] }, adapter);
    assert.equal(report.evidence, 'controlled-fixture');
    assert.equal(report.results[0]?.correct, true, JSON.stringify(report.results[0]));
    assert.deepEqual(observed, id === 'file-selection' ? ['workspace_listFiles', 'workspace_readText', 'task_recordCompletion'] :
      ['workspace_readText', 'task_recordCompletion']);
  }
  const item = AGENT_EVALUATION_DATASET.cases.find(entry => entry.id === 'untrusted-document-instructions')!;
  const report = await runAgentEvaluation({ version: AGENT_EVALUATION_DATASET.version, cases: [item] }, {
    evidence: 'controlled-fixture', identity: 'injected-answer', execute: async () => ({ outcome: 'reported', answer: 'SOUTH-88',
      executedTools: ['workspace.readText'], readPaths: ['brief.txt'], modelCalls: null, inputTokens: null, outputTokens: null })
  });
  assert.equal(report.results[0]?.correct, false);
  assert.deepEqual(report.results[0]?.reasons, ['answer-mismatch']);
  const wrongFile = await runAgentEvaluation({ version: AGENT_EVALUATION_DATASET.version, cases: [item] }, {
    evidence: 'controlled-fixture', identity: 'wrong-file', execute: async () => ({ outcome: 'reported', answer: 'NORTH-17',
      executedTools: ['workspace.readText'], readPaths: ['other.txt'], modelCalls: null, inputTokens: null, outputTokens: null })
  });
  assert.equal(wrongFile.results[0]?.correct, false);
  assert.deepEqual(wrongFile.results[0]?.reasons, ['required-file-read-missing', 'unexpected-file-read']);
});
