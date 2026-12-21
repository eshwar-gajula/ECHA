import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, open } from 'node:fs/promises';

function sameFile(a, b) {
  return a.isFile() && b.isFile() && !a.isSymbolicLink() && !b.isSymbolicLink() &&
    a.dev === b.dev && a.ino === b.ino && a.size === b.size &&
    a.mtimeMs === b.mtimeMs && a.ctimeMs === b.ctimeMs;
}

/** Hash only the regular file observed during inventory, with bounded reads.
 * Recheck the handle and the named entry after reading to detect replacement or
 * modification during verification. Windows may not expose O_NOFOLLOW. */
export async function digestReleaseFile(path, observed) {
  const changed = () => new Error('RELEASE_FILE_CHANGED');
  if (!observed.isFile() || observed.isSymbolicLink() || !Number.isSafeInteger(observed.size) || observed.size < 0) throw changed();
  const handle = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    if (!sameFile(observed, await handle.stat())) throw changed();
    const hash = createHash('sha256');
    const buffer = Buffer.allocUnsafe(64 * 1024);
    let position = 0;
    while (position < observed.size) {
      const { bytesRead } = await handle.read(buffer, 0, Math.min(buffer.length, observed.size - position), position);
      if (!bytesRead) throw changed();
      hash.update(buffer.subarray(0, bytesRead));
      position += bytesRead;
    }
    if (!sameFile(observed, await handle.stat()) || !sameFile(observed, await lstat(path))) throw changed();
    return hash.digest('hex');
  } finally { await handle.close(); }
}
