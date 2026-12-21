import { parentPort, workerData } from 'node:worker_threads';
import { createCanvas, loadImage } from '@napi-rs/canvas';

const { input, format, quality, width, height, originalWidth, originalHeight } = workerData as {
  input: Uint8Array; format: 'png' | 'jpeg'; quality: number; width: number; height: number; originalWidth: number; originalHeight: number;
};
try {
  // The parent passes validated bytes only. Never pass a URL or filesystem path to loadImage.
  const image = await loadImage(Buffer.from(input));
  if (image.width !== originalWidth || image.height !== originalHeight) throw new Error('IMAGE_TRANSFORM_FAILED');
  const canvas = createCanvas(width, height);
  const context = canvas.getContext('2d');
  if (format === 'jpeg') {
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, width, height);
  }
  context.drawImage(image, 0, 0, width, height);
  const output = format === 'png' ? await canvas.encode('png') : await canvas.encode('jpeg', quality);
  parentPort!.postMessage(Uint8Array.from(output));
} catch {
  // Decoder messages can contain data supplied by the caller.
  throw new Error('IMAGE_TRANSFORM_FAILED');
}
