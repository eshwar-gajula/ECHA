import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ApiError, createApi, type MemoryItem } from '../src/api';
import { MemoryCorrection } from '../src/ui/memory-correction';

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });
const item: MemoryItem = { id: 'memory-a', projectId: 'project-a', content: 'A preference', source: 'manual', memoryType: 'preference',
  confidence: 1, sourceMessageId: null, supersedesId: null, expiresAt: null, createdAt: '2026-12-01T00:00:00Z',
  updatedAt: '2026-12-01T00:00:00Z', revision: 1, correctedAt: null };

test('memory correction sends the expected revision, authenticated scope and cancellation', async () => {
  const controller = new AbortController();
  const requests: Array<{ path: string; method: string; body: unknown; auth: string | null; signal?: AbortSignal }> = [];
  globalThis.fetch = (async (input, init) => {
    requests.push({ path: String(input), method: init?.method ?? 'GET', body: init?.body ? JSON.parse(String(init.body)) : null,
      auth: new Headers(init?.headers).get('authorization'), signal: init?.signal ?? undefined });
    return Response.json({ ...item, revision: 2, content: 'Corrected' });
  }) as typeof fetch;
  const client = createApi('test-token');
  assert.equal((await client.correctMemory('project/a', 'memory/a', 1, 'Corrected', controller.signal)).revision, 2);
  await client.getMemory('project/a', 'memory/a', controller.signal);
  assert.deepEqual(requests, [
    { path: '/v1/projects/project%2Fa/memories/memory%2Fa', method: 'PUT', body: { revision: 1, content: 'Corrected' }, auth: 'Bearer test-token', signal: controller.signal },
    { path: '/v1/projects/project%2Fa/memories/memory%2Fa', method: 'GET', body: null, auth: 'Bearer test-token', signal: controller.signal }
  ]);
});

test('memory correction exposes conflict status to the editor', async () => {
  globalThis.fetch = (async () => Response.json({ error: 'REVISION_CONFLICT' }, { status: 409 })) as typeof fetch;
  await assert.rejects(createApi('test-token').correctMemory('project-a', 'memory-a', 1, 'New'),
    (error: unknown) => error instanceof ApiError && error.status === 409 && error.code === 'REVISION_CONFLICT');
});

test('memory correction has an accessible contextual action', () => {
  const html = renderToStaticMarkup(createElement(MemoryCorrection, { client: createApi('test-token'), item, onCorrected: () => {} }));
  assert.match(html, /aria-label="Correct memory: A preference"/);
  assert.doesNotMatch(html, /test-token/);
  const disabled = renderToStaticMarkup(createElement(MemoryCorrection, { client: null, item, onCorrected: () => {} }));
  assert.match(disabled, /disabled=""/);
});
