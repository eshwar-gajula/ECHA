import { randomUUID as fixtureRandomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createApi } from '../src/api';
import { DiagnosticsControl } from '../src/ui/diagnostics-control';
import { DiagnosticTask } from '../src/ui/diagnostic-task';

const fixtureCredential = fixtureRandomUUID();
const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });
const snapshot = { schemaVersion: 1, enabled: false, capacity: 100, dropped: 0, events: [], statistics: [] };

test('diagnostics uses authenticated local GET, opt-in PUT and clear DELETE', async () => {
  const requests: Array<{ path: string; method: string; auth: string | null; body: unknown; cache?: RequestCache }> = [];
  globalThis.fetch = (async (input, init) => {
    requests.push({ path: String(input), method: init?.method ?? 'GET', auth: new Headers(init?.headers).get('authorization'),
      body: init?.body ? JSON.parse(String(init.body)) : null, cache: init?.cache });
    return Response.json(snapshot);
  }) as typeof fetch;
  const client = createApi(fixtureCredential);
  await client.diagnostics(); await client.setDiagnostics(true); await client.clearDiagnostics();
  assert.deepEqual(requests, [
    { path: '/v1/system/diagnostics', method: 'GET', auth: `Bearer ${fixtureCredential}`, body: null, cache: 'no-store' },
    { path: '/v1/system/diagnostics', method: 'PUT', auth: `Bearer ${fixtureCredential}`, body: { enabled: true }, cache: 'no-store' },
    { path: '/v1/system/diagnostics', method: 'DELETE', auth: `Bearer ${fixtureCredential}`, body: null, cache: 'no-store' }
  ]);
});

test('diagnostics displays retained latency and failure statistics accessibly', () => {
  const cache = new QueryClient();
  cache.setQueryData(['system', 'diagnostics'], { ...snapshot, enabled: true, statistics: [{
    operation: 'model.chat', count: 3, outcomes: { ok: 2, failed: 1, cancelled: 0, timeout: 0, blocked: 0 },
    latencyMs: { p50: 12, p95: 40 }
  }] });
  const html = renderToStaticMarkup(createElement(QueryClientProvider, { client: cache }, createElement(DiagnosticsControl, { client: createApi(fixtureCredential) })));
  assert.match(html, /Retained diagnostic statistics/);
  assert.match(html, /p50 12 ms/);
  assert.match(html, /p95 40 ms/);
  assert.match(html, /1 failed or timed out/);
});

test('diagnostics explains local opt-in and exposes accessible controls', () => {
  const cache = new QueryClient();
  cache.setQueryData(['system', 'diagnostics'], snapshot);
  const html = renderToStaticMarkup(createElement(QueryClientProvider, { client: cache }, createElement(DiagnosticsControl, { client: createApi(fixtureCredential) })));
  assert.match(html, /aria-labelledby="diagnostics-heading"/);
  assert.match(html, /off by default/);
  assert.match(html, /Enable local collection/);
  assert.match(html, /Download JSON/);
  assert.match(html, /Clear events/);
  assert.doesNotMatch(html, /test-token/);
});

test('task diagnostics requests are authenticated and scoped to encoded project and task IDs', async () => {
  let captured: { path: string; auth: string | null; cache?: RequestCache } | undefined;
  globalThis.fetch = (async (input, init) => {
    captured = { path: String(input), auth: new Headers(init?.headers).get('authorization'), cache: init?.cache };
    return Response.json({ schemaVersion: 1, taskReference: 'a'.repeat(64), possiblyIncomplete: false, events: [], statistics: [] });
  }) as typeof fetch;
  await createApi(fixtureCredential).taskDiagnostics('project/a', 'task b');
  assert.deepEqual(captured, { path: '/v1/projects/project%2Fa/tasks/task%20b/diagnostics', auth: `Bearer ${fixtureCredential}`, cache: 'no-store' });
});

test('task diagnostics selector only exposes tasks from the active project', () => {
  const cache = new QueryClient();
  const task = { id: 'task-one', projectId: 'project-one', objective: 'Visible task', state: 'queued' as const,
    revision: 0, evidence: null, createdAt: '2026-01-01', updatedAt: '2026-01-01' };
  const html = renderToStaticMarkup(createElement(QueryClientProvider, { client: cache },
    createElement(DiagnosticTask, { client: createApi(fixtureCredential), projectId: 'project-one',
      tasks: [task, { ...task, id: 'task-two', projectId: 'project-two', objective: 'Private other task' }] })));
  assert.match(html, /Task diagnostics/);
  assert.match(html, /Visible task/);
  assert.doesNotMatch(html, /Private other task|task-two/);
  cache.clear();
});
