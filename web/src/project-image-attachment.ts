import type { ProjectImageAsset } from './project-image-assets';

/** Bind the downloaded PNG to the selected library entry before staging it. */
export async function projectImageAttachment(blob: Blob, asset: ProjectImageAsset, signal: AbortSignal): Promise<File> {
  signal.throwIfAborted();
  if (blob.type !== 'image/png' || blob.size !== asset.byteLength || blob.size > 2_000_000) throw new Error('Project image exceeds the chat attachment limit or is invalid.');
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', await blob.arrayBuffer()));
  signal.throwIfAborted();
  const hash = Array.from(digest, byte => byte.toString(16).padStart(2, '0')).join('');
  if (hash !== asset.sha256) throw new Error('Project image checksum mismatch.');
  const name = asset.title.normalize('NFKD').replace(/[^A-Za-z0-9_-]+/gu, '-').replace(/^-+|-+$/gu, '').slice(0, 64) || 'project-image';
  return new File([blob], `${name}-${asset.id.slice(0, 8)}.png`, { type: 'image/png' });
}
