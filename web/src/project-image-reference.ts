import type { ProjectImageAsset } from './project-image-assets';

/** Verify the exact saved image before using it as an editing reference. */
export async function readProjectImageReference(blob: Blob, asset: ProjectImageAsset, signal: AbortSignal): Promise<Blob> {
  signal.throwIfAborted();
  if (blob.type !== 'image/png' || blob.size !== asset.byteLength || blob.size < 8 || blob.size > 8 * 1024 * 1024)
    throw new Error('Invalid project image.');
  const bytes = await blob.arrayBuffer();
  signal.throwIfAborted();
  const signature = new Uint8Array(bytes, 0, 8);
  if (![137, 80, 78, 71, 13, 10, 26, 10].every((byte, index) => signature[index] === byte)) throw new Error('Invalid project image.');
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  signal.throwIfAborted();
  const hash = Array.from(digest, byte => byte.toString(16).padStart(2, '0')).join('');
  if (hash !== asset.sha256) throw new Error('Project image checksum mismatch.');
  return blob;
}
