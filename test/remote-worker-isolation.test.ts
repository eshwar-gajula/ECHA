import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { test } from 'node:test';
import { createIsolatedRemoteOllamaProcessor } from '../src/remote-worker-isolation.js';

test('isolated worker executes a bounded local model request and terminates on cancellation', { timeout: 15_000 }, async () => {
  const model = 'fixture:1';
  let hold = false, requests = 0, notify!: () => void;
  const started = new Promise<void>(resolve => { notify = resolve; });
  const server = createServer(async (req, res) => {
    for await (const _chunk of req) { /* drain request */ }
    res.setHeader('content-type', 'application/json');
    if (req.url === '/api/status') res.end(JSON.stringify({ cloud: { disabled: true } }));
    else if (req.url === '/api/tags') res.end(JSON.stringify({ models: [{ name: model, model, size: 1, digest: 'a'.repeat(64) }] }));
    else if (req.url === '/api/show') res.end(JSON.stringify({ capabilities: ['completion'] }));
    else if (req.url === '/api/chat') {
      requests++;
      if (hold) { notify(); return; }
      res.end(JSON.stringify({ model, done: true, done_reason: 'stop', message: { role: 'assistant', content: '{"summary":"A report."}' } }));
    } else { res.statusCode = 404; res.end('{}'); }
  });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  const address = server.address(); assert.ok(address && typeof address !== 'string');
  const processJob = createIsolatedRemoteOllamaProcessor({ origin: `http://127.0.0.1:${address.port}`, model });
  try {
    assert.equal(await processJob('A report.', new AbortController().signal), 'A report.');
    hold = true;
    const controller = new AbortController();
    const pending = processJob('Another report.', controller.signal);
    await started;
    controller.abort(new Error('stop isolated job'));
    await assert.rejects(pending, /stop isolated job/u);
    assert.equal(requests, 2);
  } finally { server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); }
});

test('isolated worker rejects cancelled and invalid jobs before starting a thread', async () => {
  const processJob = createIsolatedRemoteOllamaProcessor({ origin: 'http://127.0.0.1:11434', model: 'fixture:1' });
  const controller = new AbortController(); controller.abort(new Error('cancelled'));
  await assert.rejects(processJob('text', controller.signal), /cancelled/u);
  await assert.rejects(processJob('x'.repeat(20_001), new AbortController().signal), /INVALID_WORKER_OLLAMA_INPUT/u);
});
