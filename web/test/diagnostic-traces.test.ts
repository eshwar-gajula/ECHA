import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createApi, type DiagnosticSnapshot } from '../src/api';
import { DiagnosticTraces } from '../src/ui/diagnostic-traces';

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });
const id = '11223344-5566-4789-aaaa-bbccddeeff00';
const snapshot: DiagnosticSnapshot = { schemaVersion: 1, enabled: true, capacity: 512, dropped: 0, statistics: [], events: [
  { timestamp: '2026-12-18T10:00:00.000Z', traceId: id, operation: 'model.chat', outcome: 'ok', durationMs: 12 },
  { timestamp: '2026-12-18T10:00:01.000Z', traceId: id, operation: 'task.run', outcome: 'ok', durationMs: 20 }
] };

test('trace export uses the authenticated no-store endpoint and forwards cancellation', async () => {
  const controller = new AbortController();
  globalThis.fetch = (async (input, init) => {
    assert.equal(String(input), `/v1/system/diagnostics/traces/${id}`);
    assert.equal(new Headers(init?.headers).get('authorization'), 'Bearer test-token');
    assert.equal(init?.cache, 'no-store'); assert.equal(init?.signal, controller.signal);
    return Response.json({ schemaVersion: 1, traceId: id, possiblyIncomplete: false, events: snapshot.events, statistics: [] });
  }) as typeof fetch;
  const result = await createApi('test-token').diagnosticTrace(id, controller.signal);
  assert.equal(result.traceId, id); assert.equal(result.events.length, 2);
});

test('trace list exposes one accessible expandable control per trace and hides disabled collection', () => {
  const render = (data: DiagnosticSnapshot) => renderToStaticMarkup(createElement(QueryClientProvider, { client: new QueryClient() },
    createElement(DiagnosticTraces, { client: createApi('test-token'), snapshot: data })));
  const html = render(snapshot);
  assert.match(html, /aria-label="Retained traces"/);
  assert.match(html, /aria-expanded="false"/);
  assert.match(html, /aria-controls="diagnostic-trace-details"/);
  assert.match(html, /2 events/);
  assert.equal((html.match(/<button/g) ?? []).length, 1);
  assert.equal(render({ ...snapshot, enabled: false }), '');
  assert.equal(render({ ...snapshot, events: [] }), '');
});
