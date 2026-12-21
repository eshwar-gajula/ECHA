import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, open } from 'node:fs/promises';

const maxSbomBytes = 32 * 1024 * 1024;
const maxNodeSbomBytes = 64 * 1024;

export function validSbomSize(path, size) {
  const name = path.toLowerCase();
  if (!/^sbom\/[^/]+\.cdx\.json$/u.test(name)) return true;
  return Number.isSafeInteger(size) && size >= 0 &&
    size <= (name === 'sbom/node.cdx.json' ? maxNodeSbomBytes : maxSbomBytes);
}

function sameFile(a, b) {
  return a.isFile() && b.isFile() && !a.isSymbolicLink() && !b.isSymbolicLink() &&
    a.dev === b.dev && a.ino === b.ino && a.size === b.size &&
    a.mtimeMs === b.mtimeMs && a.ctimeMs === b.ctimeMs;
}

/** Read the same bounded inventory entry that was hashed, and verify the
 * bytes again before parsing. A path may be replaced after inventory checks. */
export async function readReleaseSbom(entry, file) {
  const invalid = () => new Error('RELEASE_SBOM_INVALID');
  if (!entry || !file || typeof file.path !== 'string' ||
      !/^sbom\/[^/]+\.cdx\.json$/iu.test(file.path) ||
      !/^[a-f0-9]{64}$/u.test(file.sha256 ?? '') ||
      !validSbomSize(file.path, file.size) || file.size < 1 ||
      !entry.stat.isFile() || entry.stat.isSymbolicLink() || entry.stat.size !== file.size) throw invalid();
  const handle = await open(entry.path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    if (!sameFile(entry.stat, await handle.stat())) throw invalid();
    const bytes = Buffer.alloc(file.size);
    let offset = 0;
    while (offset < bytes.length) {
      const { bytesRead } = await handle.read(bytes, offset, Math.min(64 * 1024, bytes.length - offset), offset);
      if (!bytesRead) throw invalid();
      offset += bytesRead;
    }
    const probe = Buffer.alloc(1);
    if ((await handle.read(probe, 0, 1, offset)).bytesRead ||
        !sameFile(entry.stat, await handle.stat()) || !sameFile(entry.stat, await lstat(entry.path)) ||
        createHash('sha256').update(bytes).digest('hex') !== file.sha256) throw invalid();
    try { return JSON.parse(bytes.toString('utf8')); }
    catch { throw invalid(); }
  } finally { await handle.close(); }
}
