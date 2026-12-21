import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const modelId = 'onnx-community/Kokoro-82M-v1.0-ONNX';
const revision = '1939ad2a8e416c0acfeecc08a694d14ef25f2231';
const modelDirectory = resolve(process.env.ECHA_LOCAL_SPEECH_OUTPUT_MODEL_DIRECTORY ?? join(repoRoot, '.data',
  'echa-local-speech', 'transformers-cache', 'onnx-community', 'Kokoro-82M-v1.0-ONNX', revision));
const verifyOnly = process.argv.includes('--verify-only');
const files = [
  { path: 'config.json', bytes: 44, sha256: 'df34b4f930b23447cd4dc410fabfb42eb3f24e803e6c3f97d618fb359380a36f' },
  { path: 'tokenizer.json', bytes: 3_497, sha256: '77a02c8e164413299b4b4c403b14f8e0e1c1b727db4d46a09d6327b861060a34' },
  { path: 'tokenizer_config.json', bytes: 113, sha256: 'be1cb066d6ef6b074b3f15e6a6dd21ac88ff3cdaedf325f0aaed686c70f75d20' },
  { path: 'onnx/model_quantized.onnx', bytes: 92_361_116, sha256: 'fbae9257e1e05ffc727e951ef9b9c98418e6d79f1c9b6b13bd59f5c9028a1478' },
  { path: 'voices/af_heart.bin', bytes: 522_240, sha256: 'd583ccff3cdca2f7fae535cb998ac07e9fcb90f09737b9a41fa2734ec44a8f0b' }
];

async function inspect(file) {
  const path = join(modelDirectory, file.path);
  const bytes = await readFile(path);
  if (bytes.byteLength !== file.bytes || createHash('sha256').update(bytes).digest('hex') !== file.sha256) {
    throw new Error(`Pinned local TTS asset failed integrity check: ${file.path}`);
  }
}

async function download(file) {
  const target = join(modelDirectory, file.path);
  let existingMissing = false;
  try {
    await inspect(file);
    console.log(`Verified cached TTS asset: ${file.path}`);
    return;
  } catch (error) {
    existingMissing = Boolean(error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT');
    if (verifyOnly) {
      if (existingMissing) throw new Error(`Pinned local TTS asset is missing: ${file.path}`);
      throw error;
    }
    if (!existingMissing) console.warn(`Cached TTS asset failed integrity validation; replacing it after downloading a verified copy: ${file.path}`);
  }
  const response = await fetch(`https://huggingface.co/${modelId}/resolve/${revision}/${file.path}`, { redirect: 'follow' });
  if (!response.ok || !response.body) throw new Error(`Could not download pinned public TTS asset ${file.path} (HTTP ${response.status}).`);
  const chunks = [];
  const reader = response.body.getReader();
  let received = 0;
  let lastPercent = -1;
  for (;;) {
    const result = await reader.read();
    if (result.done) break;
    received += result.value.byteLength;
    if (received > file.bytes) { await reader.cancel(); throw new Error(`Pinned TTS asset exceeded its size limit: ${file.path}`); }
    chunks.push(Buffer.from(result.value));
    const percent = Math.floor(received * 100 / file.bytes);
    if (percent >= lastPercent + 10) {
      lastPercent = percent;
      console.log(`Local TTS asset download ${percent}%: ${file.path}`);
    }
  }
  const contents = Buffer.concat(chunks, received);
  if (contents.byteLength !== file.bytes || createHash('sha256').update(contents).digest('hex') !== file.sha256) {
    throw new Error(`Pinned local TTS asset did not match its expected size and SHA-256: ${file.path}`);
  }
  await mkdir(dirname(target), { recursive: true });
  const temporary = `${target}.download-${randomUUID()}`;
  const replaced = `${target}.invalid-${randomUUID()}`;
  let existingMoved = false;
  try {
    await writeFile(temporary, contents, { flag: 'wx' });
    try { await rename(target, replaced); existingMoved = true; }
    catch (error) {
      if (!(error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT')) throw error;
    }
    try { await rename(temporary, target); }
    catch (error) {
      if (existingMoved) { await rename(replaced, target); existingMoved = false; }
      throw error;
    }
    if (existingMoved) { await rm(replaced, { force: true }); existingMoved = false; }
  } finally {
    await rm(temporary, { force: true });
    if (existingMoved) await rm(replaced, { force: true });
  }
  await inspect(file);
  console.log(`Installed and verified pinned TTS asset: ${file.path}`);
}

await mkdir(modelDirectory, { recursive: true });
for (const file of files) await download(file);
const model = await stat(join(modelDirectory, 'onnx', 'model_quantized.onnx'));
console.log(`Local Kokoro assets are installed at the pinned revision (${model.size} model bytes). This command verifies files only; run the production browser-worker acceptance to verify inference.`);
