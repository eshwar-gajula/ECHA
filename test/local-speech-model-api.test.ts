import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createApi } from '../src/api.js';
import { Store } from '../src/storage.js';
import { createHash, randomBytes } from 'node:crypto';
import { readVerifiedVoiceAsset } from '../src/voice-model-assets.js';

const token = randomBytes(32).toString('hex');
const prefix = '/v1/system/voice/models/onnx-community/whisper-tiny.en/3a6d57ee9c665610614068e8592d8baee0188181/';
const ttsPrefix = '/v1/system/voice/tts-models/onnx-community/Kokoro-82M-v1.0-ONNX/1939ad2a8e416c0acfeecc08a694d14ef25f2231/';

async function withApi(modelDirectory: string | undefined, body: (app: ReturnType<typeof createApi>) => Promise<void>, voiceOutputDirectory?: string) {
  const store = new Store(':memory:');
  const app = createApi(store, token, undefined, undefined, undefined, undefined, undefined, undefined, modelDirectory, voiceOutputDirectory);
  try { await body(app); }
  finally { app.dispose(); store.close(); }
}

test('local speech API serves only pinned, bounded public model files behind ECHA authentication', async () => {
  const parent = await mkdtemp(join(tmpdir(), 'echa-local-speech-api-'));
  const modelDirectory = join(parent, 'model');
  await mkdir(join(modelDirectory, 'onnx'), { recursive: true });
  const expected = await readFile(new URL('./fixtures/voice/whisper-config.json', import.meta.url));
  await writeFile(join(modelDirectory, 'config.json'), expected);
  try {
    await withApi(modelDirectory, async app => {
      const unauthorized = await app.request(`${prefix}config.json`);
      assert.equal(unauthorized.status, 401);

      const response = await app.request(`${prefix}config.json`, { headers: { authorization: `Bearer ${token}` } });
      assert.equal(response.status, 200);
      assert.equal(response.headers.get('content-type'), 'application/json; charset=utf-8');
      assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
      assert.equal(response.headers.get('cross-origin-resource-policy'), 'same-origin');
      assert.deepEqual(Buffer.from(await response.arrayBuffer()), expected);
      await writeFile(join(modelDirectory, 'config.json'), Buffer.alloc(expected.length));
      assert.equal((await app.request(`${prefix}config.json`, { headers: { authorization: `Bearer ${token}` } })).status, 409);
      for (const path of ['/v1/system/voice/models/onnx-community/whisper-tiny.en/config.json',
        '/v1/system/voice/models/onnx-community/whisper-tiny.en/wrong-revision/config.json']) {
        assert.equal((await app.request(path, { headers: { authorization: `Bearer ${token}` } })).status, 404);
      }

      const unknown = await app.request(`${prefix}private.key`, { headers: { authorization: `Bearer ${token}` } });
      assert.equal(unknown.status, 404);
      assert.deepEqual(await unknown.json(), { error: 'VOICE_MODEL_ASSET_NOT_FOUND' });
    });
  } finally { await rm(parent, { recursive: true, force: true }); }
});

test('local speech API reports an uninstalled model without exposing filesystem paths', async () => {
  await withApi(undefined, async app => {
    const response = await app.request(`${prefix}config.json`, { headers: { authorization: `Bearer ${token}` } });
    assert.equal(response.status, 503);
    assert.deepEqual(await response.json(), { error: 'VOICE_MODEL_NOT_INSTALLED' });
  });
});

test('local speech output API serves only exact pinned Kokoro files behind ECHA authentication', async () => {
  const parent = await mkdtemp(join(tmpdir(), 'echa-local-tts-api-'));
  const modelDirectory = join(parent, 'model');
  await mkdir(join(modelDirectory, 'voices'), { recursive: true });
  const expected = Buffer.from('{\n  "model_type": "style_text_to_speech_2"\n}');
  await writeFile(join(modelDirectory, 'config.json'), expected);
  try {
    await withApi(undefined, async app => {
      assert.equal((await app.request(`${ttsPrefix}config.json`)).status, 401);
      const response = await app.request(`${ttsPrefix}config.json`, { headers: { authorization: `Bearer ${token}` } });
      assert.equal(response.status, 200);
      assert.equal(response.headers.get('content-type'), 'application/json; charset=utf-8');
      assert.equal(response.headers.get('content-length'), '44');
      assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
      assert.equal(response.headers.get('cross-origin-resource-policy'), 'same-origin');
      assert.deepEqual(Buffer.from(await response.arrayBuffer()), expected);
      await writeFile(join(modelDirectory, 'config.json'), Buffer.alloc(44, 0x7b));
      assert.equal((await app.request(`${ttsPrefix}config.json`, { headers: { authorization: `Bearer ${token}` } })).status, 409,
        'Same-size modifications cannot be cached as the pinned model.');
      const unversioned = await app.request('/v1/system/voice/tts-models/onnx-community/Kokoro-82M-v1.0-ONNX/config.json', {
        headers: { authorization: `Bearer ${token}` }
      });
      assert.equal(unversioned.status, 404, 'Unversioned model URLs cannot revalidate across revisions.');
      const unknown = await app.request(`${ttsPrefix}voices/private.bin`, { headers: { authorization: `Bearer ${token}` } });
      assert.equal(unknown.status, 404);
      assert.deepEqual(await unknown.json(), { error: 'VOICE_MODEL_ASSET_NOT_FOUND' });
    }, modelDirectory);
  } finally { await rm(parent, { recursive: true, force: true }); }
});

test('voice asset verification binds the complete bytes and rejects changed content', async () => {
  const root = await mkdtemp(join(tmpdir(), 'echa-voice-digest-'));
  const bytes = Buffer.from('public model fixture');
  const asset = { bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex'), contentType: 'application/octet-stream' };
  try {
    await writeFile(join(root, 'asset'), bytes);
    assert.deepEqual(await readVerifiedVoiceAsset(root, 'asset', asset), bytes);
    await writeFile(join(root, 'asset'), Buffer.alloc(bytes.length));
    await assert.rejects(readVerifiedVoiceAsset(root, 'asset', asset), /VOICE_MODEL_ASSET_INVALID/u);
    await assert.rejects(readVerifiedVoiceAsset(root, '../asset', asset));
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('local speech output API rejects wrong-size assets and reports an uninstalled TTS model', async () => {
  const parent = await mkdtemp(join(tmpdir(), 'echa-local-tts-size-'));
  const modelDirectory = join(parent, 'model');
  await mkdir(join(modelDirectory, 'onnx'), { recursive: true });
  await writeFile(join(modelDirectory, 'onnx', 'model_quantized.onnx'), Buffer.from('not-the-pinned-model'));
  try {
    await withApi(undefined, async app => {
      const missing = await app.request(`${ttsPrefix}config.json`, { headers: { authorization: `Bearer ${token}` } });
      assert.equal(missing.status, 503);
      assert.deepEqual(await missing.json(), { error: 'VOICE_MODEL_NOT_INSTALLED' });
    });
    await withApi(undefined, async app => {
      const invalid = await app.request(`${ttsPrefix}onnx/model_quantized.onnx`, { headers: { authorization: `Bearer ${token}` } });
      assert.equal(invalid.status, 409);
      assert.deepEqual(await invalid.json(), { error: 'VOICE_MODEL_ASSET_INVALID' });
    }, modelDirectory);
  } finally { await rm(parent, { recursive: true, force: true }); }
});
