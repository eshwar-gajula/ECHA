import { copyFile, mkdir, stat } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptDirectory = dirname(fileURLToPath(import.meta.url));
const webDirectory = resolve(scriptDirectory, '..');
const require = createRequire(import.meta.url);
const transformersEntry = require.resolve('@huggingface/transformers');
const runtimeEntry = createRequire(transformersEntry).resolve('onnxruntime-web');
const runtimeDirectory = dirname(runtimeEntry);
const destinationDirectory = join(webDirectory, 'src', 'voice', 'onnxruntime');
const assets = ['ort-wasm-simd-threaded.asyncify.wasm'];

await mkdir(destinationDirectory, { recursive: true });
for (const asset of assets) {
  const source = join(runtimeDirectory, asset);
  const destination = join(destinationDirectory, asset);
  const [sourceInfo, destinationInfo] = await Promise.all([
    stat(source), stat(destination).catch(() => null)
  ]);
  if (destinationInfo?.size === sourceInfo.size) continue;
  await copyFile(source, destination);
}
console.log('Prepared the matching ONNX Runtime WASM module and binary for the local speech worker.');
