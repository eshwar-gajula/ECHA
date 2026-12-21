import { parentPort, workerData } from 'node:worker_threads';
import { createCanvas, loadImage } from '@napi-rs/canvas';

const { left, right, width, height, difference } = workerData as {
  left: Uint8Array; right: Uint8Array; width: number; height: number; difference: boolean;
};
try {
  const read = async (bytes: Uint8Array) => {
    const image = await loadImage(Buffer.from(bytes));
    if (image.width !== width || image.height !== height) throw new Error('IMAGE_COMPARISON_FAILED');
    const canvas = createCanvas(width, height);
    const context = canvas.getContext('2d');
    context.drawImage(image, 0, 0);
    return context.getImageData(0, 0, width, height).data;
  };
  const a = await read(left), b = await read(right);
  const pixels = width * height;
  const diffCanvas = difference ? createCanvas(width, height) : undefined;
  const diffContext = diffCanvas?.getContext('2d');
  const diffData = diffContext?.createImageData(width, height);
  let changedPixels = 0, sum = 0, maxChannelDifference = 0;
  for (let i = 0; i < a.length; i += 4) {
    let pixelMax = 0;
    for (let channel = 0; channel < 4; channel++) {
      const delta = Math.abs(a[i + channel]! - b[i + channel]!);
      sum += delta; pixelMax = Math.max(pixelMax, delta);
    }
    if (pixelMax) changedPixels++;
    maxChannelDifference = Math.max(maxChannelDifference, pixelMax);
    // Grayscale brightness is the largest absolute RGBA channel difference.
    if (diffData) {
      diffData.data[i] = pixelMax; diffData.data[i + 1] = pixelMax;
      diffData.data[i + 2] = pixelMax; diffData.data[i + 3] = 255;
    }
  }
  if (diffContext && diffData) diffContext.putImageData(diffData, 0, 0);
  const png = diffCanvas ? await diffCanvas.encode('png') : undefined;
  if (png && png.length > 8 * 1024 * 1024) throw new Error('IMAGE_COMPARISON_FAILED');
  parentPort!.postMessage({ width, height, pixels, changedPixels, meanAbsoluteChannelDifference: sum / (pixels * 4),
    maxChannelDifference, ...(png ? { difference: Uint8Array.from(png) } : {}) });
} catch {
  throw new Error('IMAGE_COMPARISON_FAILED');
}
