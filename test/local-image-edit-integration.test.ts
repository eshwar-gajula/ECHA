import assert from 'node:assert/strict';
import test from 'node:test';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { createCanvas } from '@napi-rs/canvas';
import { createApi } from '../src/api.js';
import { Store } from '../src/storage.js';
import { inspectLocalImage } from '../src/local-image-transform.js';

test('authenticated edit accepts a large scoped upload through a real loopback provider without persistence', async () => {
  const canvas = createCanvas(768, 768), ctx = canvas.getContext('2d');
  const pixels = ctx.createImageData(768, 768);
  const noise = randomBytes(768 * 768 * 4);
  for (let i = 3; i < noise.length; i += 4) noise[i] = 255;
  pixels.data.set(noise); ctx.putImageData(pixels, 0, 0);
  const source = canvas.toBuffer('image/png', { title: 'PRIVATE SOURCE METADATA' });
  assert.ok(source.length > 1_048_576 && source.length < 8 * 1024 * 1024);
  const output = createCanvas(256, 256).toBuffer('image/png', { title: 'PRIVATE OUTPUT METADATA' });
  let requests = 0, payload: Record<string, unknown> | undefined, path: string | undefined;
  const server = createServer(async (req, res) => {
    requests++; path = req.url;
    try {
      const chunks: Buffer[] = [];
      let bytes = 0;
      for await (const chunk of req) {
        bytes += Buffer.byteLength(chunk);
        if (bytes > 12_000_000) { res.writeHead(413).end(); return; }
        chunks.push(Buffer.from(chunk));
      }
      payload = JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>;
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ images: [output.toString('base64')], info: 'private provider data' }));
    } catch { res.writeHead(400).end(); }
  });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  const address = server.address(); assert.ok(address && typeof address !== 'string');
  const previous = process.env.ECHA_LOCAL_IMAGE_GENERATION_URL;
  process.env.ECHA_LOCAL_IMAGE_GENERATION_URL = 'http://127.0.0.1:' + address.port;
  const store = new Store(':memory:');
  const token = randomBytes(32).toString('hex');
  const app = createApi(store, token);
  try {
    const project = store.createProject('Image edit'), other = store.createProject('Other project');
    const url = '/v1/projects/' + project.id + '/images/edit';
    const headers = { authorization: 'Bearer ' + token };
    const form = () => {
      const data = new FormData();
      data.append('source', new Blob([new Uint8Array(source)], { type: 'image/png' }), '../../private-name.png');
      data.append('options', JSON.stringify({ prompt: 'A synthetic edit', width: 256, height: 256, steps: 10, denoising: 0.4 }));
      return data;
    };
    const eventCount = () => (store.db.prepare('SELECT COUNT(*) AS count FROM events').get() as { count: number }).count;
    const before = eventCount();
    const otherBefore = store.events(other.id);
    assert.equal((await app.request(url, { method: 'POST', body: form() })).status, 401);
    assert.equal((await app.request(url + '/status')).status, 401);
    assert.equal((await app.request('/v1/projects/missing/images/edit', { method: 'POST', headers, body: form() })).status, 404);
    assert.equal(requests, 0);
    const status = await app.request(url + '/status', { headers });
    assert.deepEqual(await status.json(), { configured: true });
    const response = await app.request(url, { method: 'POST', headers, body: form() });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('content-type'), 'image/png');
    assert.equal(response.headers.get('cache-control'), 'private, no-store');
    const result = Buffer.from(await response.arrayBuffer());
    assert.deepEqual(inspectLocalImage(result), { format: 'png', width: 256, height: 256 });
    assert.doesNotMatch(result.toString('latin1'), /PRIVATE OUTPUT METADATA/u);
    assert.equal(path, '/sdapi/v1/img2img'); assert.equal(requests, 1);
    assert.ok(payload);
    const sent = payload.init_images as string[];
    assert.equal(sent.length, 1);
    const sanitized = Buffer.from(sent[0]!, 'base64');
    assert.deepEqual(inspectLocalImage(sanitized), { format: 'png', width: 256, height: 256 });
    assert.doesNotMatch(sanitized.toString('latin1'), /PRIVATE SOURCE METADATA|private-name/u);
    assert.equal(payload.include_init_images, false);
    assert.equal(payload.save_images, false);
    assert.deepEqual(store.events(other.id), otherBefore);
    assert.equal(eventCount(), before);
    const oversized = new FormData();
    oversized.append('source', new Blob([new Uint8Array(8 * 1024 * 1024 + 1)], { type: 'image/png' }), 'large.png');
    oversized.append('options', '{}');
    assert.equal((await app.request(url, { method: 'POST', headers, body: oversized })).status, 413);
    assert.equal(requests, 1); assert.equal(eventCount(), before);
  } finally {
    app.dispose(); store.close();
    if (previous === undefined) delete process.env.ECHA_LOCAL_IMAGE_GENERATION_URL;
    else process.env.ECHA_LOCAL_IMAGE_GENERATION_URL = previous;
    server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
});
