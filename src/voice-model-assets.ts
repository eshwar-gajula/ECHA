import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { open, realpath } from 'node:fs/promises';
import { isAbsolute, relative, resolve, sep } from 'node:path';

export const WHISPER_REVISION = '3a6d57ee9c665610614068e8592d8baee0188181';
export const KOKORO_REVISION = '1939ad2a8e416c0acfeecc08a694d14ef25f2231';
export const WHISPER_ROUTE = `/v1/system/voice/models/onnx-community/whisper-tiny.en/${WHISPER_REVISION}/`;
export const KOKORO_ROUTE = `/v1/system/voice/tts-models/onnx-community/Kokoro-82M-v1.0-ONNX/${KOKORO_REVISION}/`;

type Asset = { bytes: number; sha256: string; contentType: string };
const json = 'application/json; charset=utf-8', binary = 'application/octet-stream';
// SHA-256 and byte lengths from the pinned Hub revision metadata. Local
// files are verified before any bytes receive an immutable cache header.
export const whisperAssets: ReadonlyMap<string, Asset> = new Map([
  ['config.json', { bytes: 2197, sha256: '251ea843b5901a99efa58c0b99b8052c6019aa3e7d2baf46693a1128ff606233', contentType: json }],
  ['generation_config.json', { bytes: 1646, sha256: '7b2e8451ed5f118e75fdd991409d72119d21d2fef1eba9723f68fb9c57fe5dc9', contentType: json }],
  ['preprocessor_config.json', { bytes: 339, sha256: 'a6a76d28c93edb273669eb9e0b0636a2bddbb1272c3261e47b7ca6dfdbac1b8d', contentType: json }],
  ['tokenizer_config.json', { bytes: 282662, sha256: '93879c3dccdd4b976f709acd85b44778873f30c275e67026f30ca1e4c975230c', contentType: json }],
  ['tokenizer.json', { bytes: 2405679, sha256: '5eb60cec1e77aeeb6869a2bb5a8e01a84c3fe5d072d75369343021fe6f5310d0', contentType: json }],
  ['onnx/decoder_model_merged_quantized.onnx', { bytes: 30718858, sha256: 'c0592d0749413c960569e1c7fb806b060d5d18f3ebad4a95cbf9a77dc6e9be52', contentType: binary }],
  ['onnx/encoder_model_quantized.onnx', { bytes: 10124993, sha256: 'e93ec822f16a8fd264e7de972ad17d615ea7334b75a52d54c50c2e18dd503a25', contentType: binary }]
]);
export const kokoroAssets: ReadonlyMap<string, Asset> = new Map([
  ['config.json', { bytes: 44, sha256: 'df34b4f930b23447cd4dc410fabfb42eb3f24e803e6c3f97d618fb359380a36f', contentType: json }],
  ['tokenizer.json', { bytes: 3497, sha256: '77a02c8e164413299b4b4c403b14f8e0e1c1b727db4d46a09d6327b861060a34', contentType: json }],
  ['tokenizer_config.json', { bytes: 113, sha256: 'be1cb066d6ef6b074b3f15e6a6dd21ac88ff3cdaedf325f0aaed686c70f75d20', contentType: json }],
  ['onnx/model_quantized.onnx', { bytes: 92361116, sha256: 'fbae9257e1e05ffc727e951ef9b9c98418e6d79f1c9b6b13bd59f5c9028a1478', contentType: binary }],
  ['voices/af_heart.bin', { bytes: 522240, sha256: 'd583ccff3cdca2f7fae535cb998ac07e9fcb90f09737b9a41fa2734ec44a8f0b', contentType: binary }]
]);

// The largest pinned model is about 92 MB. Bound simultaneous verification
// buffers across both speech endpoints, including reads that fail early.
const MAX_VOICE_ASSET_BYTES = 100 * 1024 * 1024;
const MAX_CONCURRENT_VOICE_READS = 2;
let activeVoiceReads = 0;

export async function readVerifiedVoiceAsset(directory: string, path: string, asset: Asset): Promise<Buffer> {
  if (!Number.isSafeInteger(asset.bytes) || asset.bytes < 0 || asset.bytes > MAX_VOICE_ASSET_BYTES ||
    !/^[a-f0-9]{64}$/u.test(asset.sha256)) throw new Error('VOICE_MODEL_ASSET_INVALID');
  if (activeVoiceReads >= MAX_CONCURRENT_VOICE_READS) throw new Error('VOICE_MODEL_ASSET_BUSY');
  activeVoiceReads++;
  try { return await readAsset(directory, path, asset); }
  finally { activeVoiceReads--; }
}

async function readAsset(directory: string, path: string, asset: Asset): Promise<Buffer> {
  const root = await realpath(directory), file = await realpath(resolve(root, path));
  const rel = relative(root, file);
  if (rel !== path.split('/').join(sep) || rel.startsWith(`..${sep}`) || isAbsolute(rel)) throw new Error('VOICE_MODEL_ASSET_NOT_FOUND');
  const handle = await open(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size !== asset.bytes) throw new Error('VOICE_MODEL_ASSET_INVALID');
    const bytes = Buffer.alloc(asset.bytes);
    let offset = 0;
    while (offset < bytes.length) {
      const result = await handle.read(bytes, offset, bytes.length - offset, offset);
      if (!result.bytesRead) throw new Error('VOICE_MODEL_ASSET_INVALID');
      offset += result.bytesRead;
    }
    if ((await handle.stat()).size !== asset.bytes || createHash('sha256').update(bytes).digest('hex') !== asset.sha256)
      throw new Error('VOICE_MODEL_ASSET_INVALID');
    return bytes;
  } finally { await handle.close(); }
}
