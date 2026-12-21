import { constants } from 'node:fs';
import { lstat, open } from 'node:fs/promises';

export const MAX_RELEASE_MANIFEST_BYTES = 20_000_000;

function sameManifest(a, b) {
  return a.isFile() && b.isFile() && !a.isSymbolicLink() && !b.isSymbolicLink() &&
    a.dev === b.dev && a.ino === b.ino && a.size === b.size &&
    a.mtimeMs === b.mtimeMs && a.ctimeMs === b.ctimeMs;
}

/** Read the exact bounded bytes that will be pinned and parsed. A pathname can
 * change after lstat, so validate the open handle and named entry as well. */
export async function readReleaseManifest(path, observed) {
  const invalid = () => new Error('RELEASE_MANIFEST_INVALID');
  const initial = observed ?? await lstat(path);
  if (!initial.isFile() || initial.isSymbolicLink() || !Number.isSafeInteger(initial.size) ||
      initial.size < 1 || initial.size > MAX_RELEASE_MANIFEST_BYTES) throw invalid();
  const file = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    if (!sameManifest(initial, await file.stat())) throw invalid();
    const bytes = Buffer.alloc(initial.size);
    let offset = 0;
    while (offset < bytes.length) {
      const { bytesRead } = await file.read(bytes, offset, Math.min(64 * 1024, bytes.length - offset), offset);
      if (!bytesRead) throw invalid();
      offset += bytesRead;
    }
    const probe = Buffer.alloc(1);
    if ((await file.read(probe, 0, 1, offset)).bytesRead || !sameManifest(initial, await file.stat()) ||
        !sameManifest(initial, await lstat(path))) throw invalid();
    return bytes;
  } finally { await file.close(); }
}
