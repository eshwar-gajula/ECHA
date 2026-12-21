import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createApi } from '../src/api.js';
import { startEchaTransport } from '../src/elysia-transport.js';
import { Store } from '../src/storage.js';

async function freePort() {
  const socket = createServer();
  await new Promise<void>((resolve, reject) => { socket.once('error', reject); socket.listen(0, '127.0.0.1', resolve); });
  const address = socket.address();
  assert.ok(address && typeof address !== 'string');
  await new Promise<void>((resolve, reject) => socket.close(error => error ? reject(error) : resolve()));
  return address.port;
}

test('Elysia Node transport preserves Hono authentication, static policy, bodies and live SSE', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'echa-elysia-'));
  const store = new Store(join(directory, 'store.db')), token = randomBytes(32).toString('hex');
  writeFileSync(join(directory, 'index.html'), '<!doctype html><title>ECHA</title>');
  const api = createApi(store, token, undefined, directory);
  const port = await freePort(), transport = startEchaTransport(api.fetch, port), origin = `http://127.0.0.1:${port}`;
  const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
  const controller = new AbortController();
  try {
    assert.equal((await fetch(`${origin}/health`)).status, 200);
    const home = await fetch(origin);
    assert.equal(home.status, 200); assert.match(await home.text(), /ECHA/u);
    assert.match(home.headers.get('content-security-policy') ?? '', /frame-ancestors 'none'/u);
    assert.equal((await fetch(`${origin}/v1/projects`)).status, 401);
    const created = await fetch(`${origin}/v1/projects`, { method: 'POST', headers, body: JSON.stringify({ name: 'Transport' }) });
    assert.equal(created.status, 201);
    const project = await created.json() as { id: string };
    assert.ok(project.id);
    const stream = await fetch(`${origin}/v1/projects/${project.id}/events/stream`, { headers, signal: controller.signal });
    assert.equal(stream.status, 200); assert.match(stream.headers.get('content-type') ?? '', /text\/event-stream/u);
    const reader = stream.body!.getReader();
    const first = await reader.read();
    assert.equal(first.done, false); assert.match(new TextDecoder().decode(first.value), /event: /u);
    controller.abort();
    await reader.cancel().catch(() => {});
  } finally {
    controller.abort();
    await Promise.allSettled([api.dispose(), transport.stop(true)]);
    store.close(); rmSync(directory, { recursive: true, force: true });
  }
  await assert.rejects(fetch(`${origin}/health`, { signal: AbortSignal.timeout(2000) }));
});

test('transport rejects invalid ports before listening', () => {
  for (const port of [0, -1, 65536, NaN, 1.5]) assert.throws(() => startEchaTransport(() => new Response(), port), /INVALID_ECHA_TRANSPORT_PORT/u);
});

test('client disconnect cancels the mounted request and streaming body', async () => {
  let disconnected = false;
  const port = await freePort();
  const transport = startEchaTransport(request => {
    request.signal.addEventListener('abort', () => { disconnected = true; }, { once: true });
    return new Response(new ReadableStream<Uint8Array>({
      start(controller) { controller.enqueue(new TextEncoder().encode('data: first\n\n')); },
      cancel() { disconnected = true; }
    }), { headers: { 'content-type': 'text/event-stream' } });
  }, port);
  const abort = new AbortController();
  try {
    const response = await fetch(`http://127.0.0.1:${port}/stream`, { signal: abort.signal });
    const reader = response.body!.getReader();
    assert.equal(new TextDecoder().decode((await reader.read()).value), 'data: first\n\n');
    abort.abort();
    for (let i = 0; i < 100 && !disconnected; i++) await new Promise(resolve => setTimeout(resolve, 20));
    assert.equal(disconnected, true);
  } finally { abort.abort(); await transport.stop(true); }
});
