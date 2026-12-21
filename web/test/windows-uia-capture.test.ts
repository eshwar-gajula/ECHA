import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { createApi } from '../src/api.js';
import { validWindowCapture } from '../src/ui/windows-uia-capture.js';

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

function pngHeader(width = 2, height = 3) {
  const bytes = Buffer.alloc(33);
  Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]).copy(bytes);
  bytes.writeUInt32BE(13, 8); bytes.write('IHDR', 12); bytes.writeUInt32BE(width, 16); bytes.writeUInt32BE(height, 20);
  bytes[24] = 8; bytes[25] = 6;
  return { format: 'png' as const, width, height, dpi: 96, data: bytes.toString('base64') };
}

test('capture preview accepts bounded PNG headers with matching dimensions', () => {
  const capture = pngHeader();
  assert.equal(validWindowCapture(capture), true);
  for (const invalid of [null, {}, { ...capture, format: 'jpeg' }, { ...capture, width: 4 },
    { ...capture, height: 769 }, { ...capture, dpi: 47 }, { ...capture, dpi: 769 },
    { ...capture, data: 'not-base64!' }, { ...capture, data: 'A'.repeat(4_266_672) },
    { ...capture, data: capture.data.slice(1) }]) assert.equal(validWindowCapture(invalid), false);
});

test('capture approval, revocation and capture use encoded authenticated project routes', async () => {
  const requests: Array<{ path: string; method: string; authorization: string | null; cache?: RequestCache; body: unknown; signal?: AbortSignal }> = [];
  globalThis.fetch = (async (input, init) => {
    requests.push({ path: new URL(String(input), 'http://localhost').pathname, method: init?.method ?? 'GET',
      authorization: new Headers(init?.headers).get('authorization'), cache: init?.cache,
      body: init?.body ? JSON.parse(String(init.body)) : null, signal: init?.signal ?? undefined });
    return Response.json({ approvalId: 'approval', expiresInSeconds: 30, revoked: true, ...pngHeader() });
  }) as typeof fetch;
  const client = createApi('capture-token');
  const controller = new AbortController();
  await client.approveWindowCapture('project / one', 'window / one');
  await client.captureWindow('project / one', 'approval / one', controller.signal);
  await client.revokeWindowCapture('project / one', 'approval / one');
  const prefix = '/v1/projects/project%20%2F%20one/computer/windows/';
  assert.deepEqual(requests.map(({ path, method, body }) => ({ path, method, body })), [
    { path: `${prefix}window%20%2F%20one/capture-approvals`, method: 'POST', body: null },
    { path: `${prefix}captures`, method: 'POST', body: { approvalId: 'approval / one' } },
    { path: `${prefix}capture-approvals/approval%20%2F%20one`, method: 'DELETE', body: null }
  ]);
  assert.ok(requests.every(request => request.authorization === 'Bearer capture-token' && request.cache === 'no-store'));
  assert.equal(requests[1]?.signal, controller.signal);
});
