import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { readVerifiedVoiceAsset } from '../src/voice-model-assets.js';

test('voice asset reads bound concurrent allocations and release capacity after success or failure', async () => {
  const root = await mkdtemp(join(tmpdir(), 'echa-voice-admission-'));
  const bytes = Buffer.from('pinned voice data');
  const asset = { bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex'), contentType: 'application/octet-stream' };
  try {
    await writeFile(join(root, 'asset'), bytes);
    const first = readVerifiedVoiceAsset(root, 'asset', asset);
    const second = readVerifiedVoiceAsset(root, 'missing', asset);
    // Attach a rejection handler before yielding, including for the failed read.
    const secondResult = assert.rejects(second);
    await assert.rejects(readVerifiedVoiceAsset(root, 'asset', asset), /VOICE_MODEL_ASSET_BUSY/u);
    assert.deepEqual(await first, bytes);
    await secondResult;
    assert.deepEqual(await readVerifiedVoiceAsset(root, 'asset', asset), bytes);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('voice asset descriptors cannot allocate unbounded or malformed buffers', async () => {
  const asset = { bytes: 1, sha256: 'a'.repeat(64), contentType: 'application/octet-stream' };
  for (const descriptor of [{ ...asset, bytes: 101 * 1024 * 1024 }, { ...asset, bytes: -1 },
    { ...asset, bytes: 1.5 }, { ...asset, sha256: 'invalid' }]) {
    await assert.rejects(readVerifiedVoiceAsset('.', 'asset', descriptor), /VOICE_MODEL_ASSET_INVALID/u);
  }
});
