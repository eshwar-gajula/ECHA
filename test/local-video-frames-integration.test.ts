import assert from 'node:assert/strict';
import test from 'node:test';
import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { promisify } from 'node:util';
import { createApi } from '../src/api.js';
import { Store } from '../src/storage.js';
import { inspectLocalImage } from '../src/local-image-transform.js';

const ffmpeg = process.env.ECHA_TEST_FFMPEG_PATH;
const execute = promisify(execFile);

test('authenticated video frame extraction with real local FFmpeg', { skip: !ffmpeg }, async () => {
  assert.ok(ffmpeg);
  // Generate a short synthetic MP4 entirely in memory using fixed arguments.
  const { stdout } = await execute(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-nostdin',
    '-f', 'lavfi', '-i', 'color=c=red:s=320x180:r=10:d=2', '-an', '-c:v', 'libx264',
    '-pix_fmt', 'yuv420p', '-movflags', 'frag_keyframe+empty_moov', '-f', 'mp4', 'pipe:1'],
  { encoding: 'buffer', maxBuffer: 8 * 1024 * 1024, timeout: 20_000, windowsHide: true });
  const previous = process.env.ECHA_FFMPEG_PATH;
  process.env.ECHA_FFMPEG_PATH = ffmpeg;
  const store = new Store(':memory:'), token = randomBytes(32).toString('hex');
  const app = createApi(store, token);
  try {
    const project = store.createProject('Video fixture'), other = store.createProject('Other');
    const path = '/v1/projects/' + project.id + '/video/frames';
    const headers = { authorization: 'Bearer ' + token, 'content-type': 'video/mp4' };
    const post = (bytes: Uint8Array, signal?: AbortSignal) => ({
      method: 'POST', headers, body: new Uint8Array(bytes), signal
    });
    const countEvents = () => (store.db.prepare('SELECT COUNT(*) AS count FROM events').get() as { count: number }).count;
    const before = countEvents(), otherBefore = store.events(other.id);
    assert.equal((await app.request(path + '/status')).status, 401);
    assert.equal((await app.request(path + '?seconds=0', { method: 'POST', body: new Uint8Array(stdout) })).status, 401);
    assert.equal((await app.request(path.replace(project.id, 'missing') + '?seconds=0', post(stdout))).status, 404);
    assert.deepEqual(await (await app.request(path + '/status', { headers })).json(), { configured: true });
    assert.equal((await app.request(path + '?seconds=-1', post(stdout))).status, 400);
    assert.equal((await app.request(path + '?seconds=0', post(Buffer.from('not an MP4')))).status, 400);
    const abort = new AbortController(); abort.abort();
    assert.equal((await app.request(path + '?seconds=0', post(stdout, abort.signal))).status, 408);
    const response = await app.request(path + '?seconds=0.5', post(stdout));
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'private, no-store');
    assert.equal(response.headers.get('content-type'), 'image/png');
    assert.equal(response.headers.get('x-image-width'), '320');
    assert.equal(response.headers.get('x-image-height'), '180');
    assert.deepEqual(inspectLocalImage(new Uint8Array(await response.arrayBuffer())), { format: 'png', width: 320, height: 180 });
    assert.equal(countEvents(), before);
    assert.deepEqual(store.events(other.id), otherBefore);
  } finally {
    app.dispose(); store.close();
    if (previous === undefined) delete process.env.ECHA_FFMPEG_PATH; else process.env.ECHA_FFMPEG_PATH = previous;
  }
});
