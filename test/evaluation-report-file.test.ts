import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, mkdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { readEvaluationReportFile } from '../src/evaluation-report-file.js';
import { runAgentEvaluation, type EvaluationDataset } from '../src/agent-evaluation.js';

test('evaluation reports are bounded regular JSON files', async () => {
  const root = await mkdtemp(join(tmpdir(), 'echa-evaluation-report-'));
  try {
    const report = join(root, 'report.json');
    await writeFile(report, '{"schemaVersion":1}');
    assert.deepEqual(await readEvaluationReportFile(report), { schemaVersion: 1 });
    await writeFile(report, '{');
    await assert.rejects(readEvaluationReportFile(report), /INVALID_EVALUATION_REPORT_FILE/u);
    await writeFile(report, Buffer.alloc(128 * 1024 + 1));
    await assert.rejects(readEvaluationReportFile(report), /INVALID_EVALUATION_REPORT_FILE/u);
    const directory = join(root, 'directory'); await mkdir(directory);
    await assert.rejects(readEvaluationReportFile(directory), /INVALID_EVALUATION_REPORT_FILE/u);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('evaluation report reader refuses symbolic links where supported', async t => {
  const root = await mkdtemp(join(tmpdir(), 'echa-evaluation-link-'));
  try {
    await writeFile(join(root, 'report'), '{}');
    try { await symlink(join(root, 'report'), join(root, 'link')); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EPERM') { t.skip('Symbolic links unavailable'); return; }
      throw error;
    }
    await assert.rejects(readEvaluationReportFile(join(root, 'link')), /INVALID_EVALUATION_REPORT_FILE/u);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('comparison command distinguishes regressions, incompatible reports and usage errors', async () => {
  const root = await mkdtemp(join(tmpdir(), 'echa-evaluation-cli-'));
  const dataset: EvaluationDataset = { version: 'cli-test', cases: [{ id: 'literal', category: 'instructions',
    objective: 'Return ORBIT', expected: { outcome: 'reported', answer: 'ORBIT', requiredTools: [], allowedTools: [] }, timeoutMs: 1000 }] };
  const report = await runAgentEvaluation(dataset, { evidence: 'controlled-fixture', identity: 'test', execute: async () => ({
    outcome: 'reported', answer: 'ORBIT', executedTools: [], modelCalls: 1, inputTokens: null, outputTokens: null
  }) });
  const baseline = join(root, 'baseline.json'), candidate = join(root, 'candidate.json');
  const invoke = (...args: string[]) => spawnSync(process.execPath, ['--import', 'tsx', 'scripts/compare-agent-evaluations.ts', ...args],
    { encoding: 'utf8', timeout: 15000, windowsHide: true });
  try {
    await writeFile(baseline, JSON.stringify(report));
    await writeFile(candidate, JSON.stringify(report));
    const same = invoke(baseline, candidate);
    assert.equal(same.status, 0, same.stderr);
    assert.equal(JSON.parse(same.stdout).passed, true);
    report.results[0]!.correct = false;
    report.results[0]!.reasons = ['answer-mismatch'];
    await writeFile(candidate, JSON.stringify(report));
    const regression = invoke(baseline, candidate);
    assert.equal(regression.status, 1, regression.stderr);
    assert.deepEqual(JSON.parse(regression.stdout).results[0].regressions, ['correctness']);
    await writeFile(candidate, '{');
    assert.equal(invoke(baseline, candidate).status, 2);
    assert.equal(invoke().status, 2);
  } finally { await rm(root, { recursive: true, force: true }); }
});
