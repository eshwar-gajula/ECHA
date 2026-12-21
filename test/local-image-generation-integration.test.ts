import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import test from 'node:test';
import { createCanvas } from '@napi-rs/canvas';
import { createApi } from '../src/api.js';
import { inspectLocalImage } from '../src/local-image-transform.js';
import { Store } from '../src/storage.js';

test('authenticated project generation uses only the configured loopback service', async () => {
  const png = createCanvas(256, 256).toBuffer('image/png');
  const requests: Array<{ path?: string; body: unknown }> = [];
  const server = createServer(async (request, response) => {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(Buffer.from(chunk));
    requests.push({ ...(request.url ? { path: request.url } : {}), body: JSON.parse(Buffer.concat(chunks).toString()) });
    response.writeHead(200, { 'content-type': 'application/json' });
    response.end(JSON.stringify({ images: [png.toString('base64')], info: 'private fixture metadata' }));
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const previous = process.env.ECHA_LOCAL_IMAGE_GENERATION_URL;
  process.env.ECHA_LOCAL_IMAGE_GENERATION_URL = `http://127.0.0.1:${address.port}`;
  const store = new Store(':memory:');
  const token = randomBytes(32).toString('hex');
  const api = createApi(store, token);
  try {
    const project = store.createProject('Generation integration');
    const before = store.events(project.id);
    const base = `/v1/projects/${project.id}/images`;
    const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
    const input = { prompt: 'A synthetic square', width: 256, height: 256, steps: 10, seed: 42 };
    assert.equal((await api.request(base + '/generation/status')).status, 401);
    assert.equal((await api.request(base + '/generate', { method: 'POST', body: JSON.stringify(input) })).status, 401);
    assert.equal((await api.request('/v1/projects/missing/images/generate', { method: 'POST', headers, body: JSON.stringify(input) })).status, 404);
    assert.deepEqual(await (await api.request(base + '/generation/status', { headers })).json(), { configured: true });
    assert.equal(requests.length, 0);
    const response = await api.request(base + '/generate', { method: 'POST', headers, body: JSON.stringify(input) });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'private, no-store');
    assert.deepEqual(inspectLocalImage(new Uint8Array(await response.arrayBuffer())), { format: 'png', width: 256, height: 256 });
    assert.deepEqual(requests, [{ path: '/sdapi/v1/txt2img', body: { ...input, batch_size: 1, n_iter: 1, send_images: true, save_images: false } }]);
    assert.deepEqual(store.events(project.id), before);
  } finally {
    api.dispose(); store.close();
    if (previous === undefined) delete process.env.ECHA_LOCAL_IMAGE_GENERATION_URL;
    else process.env.ECHA_LOCAL_IMAGE_GENERATION_URL = previous;
    server.closeAllConnections();
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  }
});
