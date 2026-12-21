import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createApi } from '../src/api.js';
import { isWorkspaceLintReport, WorkspaceLintPanel } from '../src/ui/workspace-lint-panel.js';

const report = { mode: 'bounded-typescript', filesChecked: 2, sourceFingerprint: 'a'.repeat(64), truncated: false, durationMs: 4,
  diagnostics: [{ path: 'src/main.ts', line: 2, column: 1, code: 90001, message: 'Remove the debugger statement.', severity: 'error' }] };

test('lint reports accept bounded diagnostics and reject unsafe or malformed responses', () => {
  assert.equal(isWorkspaceLintReport(report), true);
  assert.equal(isWorkspaceLintReport({ ...report, diagnostics: [], truncated: true }), true);
  for (const candidate of [null, { ...report, sourceFingerprint: 'wrong' }, { ...report, mode: 'other' },
    { ...report, filesChecked: -1 }, { ...report, durationMs: -1 }, { ...report, diagnostics: Array(501).fill(report.diagnostics[0]) },
    ...['../secret.ts', '/absolute.ts', 'C:/secret.ts', 'src\\secret.ts', 'src/\u0000file.ts'].map(path =>
      ({ ...report, diagnostics: [{ ...report.diagnostics[0], path }] })),
    { ...report, diagnostics: [{ ...report.diagnostics[0], line: 0 }] },
    { ...report, diagnostics: [{ ...report.diagnostics[0], severity: 'unknown' }] }]) {
    assert.equal(isWorkspaceLintReport(candidate), false);
  }
});

test('lint panel exposes explicit action and never performs work on initial render', () => {
  let calls = 0;
  const client = { ...createApi('fixture'), lintWorkspace: async () => { calls++; throw new Error('unexpected'); } };
  const html = renderToStaticMarkup(createElement(WorkspaceLintPanel, { client, projectId: 'p', taskId: 't',
    describeError: () => 'Failed', onRefreshEvidence: () => {}, onOpenLocation: () => {} }));
  assert.match(html, /aria-label="Workspace source lint"/u);
  assert.match(html, /Lint saved sources/u);
  assert.match(html, /Project scripts and configuration are not executed/u);
  assert.equal(calls, 0);
});

test('lint client sends scoped POST and forwards cancellation', async () => {
  const original = globalThis.fetch;
  const controller = new AbortController();
  try {
    globalThis.fetch = async (input, options) => {
      assert.equal(input, '/v1/projects/p%2F1/tasks/t%202/workspace/lint');
      assert.equal(options?.method, 'POST');
      assert.equal(options?.signal, controller.signal);
      assert.equal(new Headers(options?.headers).get('authorization'), 'Bearer fixture');
      return new Response(JSON.stringify(report), { status: 200, headers: { 'content-type': 'application/json' } });
    };
    assert.deepEqual(await createApi('fixture').lintWorkspace('p/1', 't 2', controller.signal), report);
  } finally { globalThis.fetch = original; }
});
