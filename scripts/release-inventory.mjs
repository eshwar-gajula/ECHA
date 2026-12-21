import { lstat, readdir } from 'node:fs/promises';
import { join, relative, resolve, sep } from 'node:path';
import { digestReleaseFile } from './release-file-digest.mjs';

/** Inventory the exact regular files observed, using bounded streaming hashes.
 * Refuse redirects and detect changes to each file or directory during the scan. */
export async function inventoryRelease(directory) {
  const root = resolve(directory);
  const files = [];
  const names = new Set();
  const sameDirectory = (a, b) => a.isDirectory() && b.isDirectory() && !a.isSymbolicLink() &&
    !b.isSymbolicLink() && a.dev === b.dev && a.ino === b.ino &&
    a.mtimeMs === b.mtimeMs && a.ctimeMs === b.ctimeMs;
  async function visit(folder) {
    const before = await lstat(folder);
    if (!before.isDirectory() || before.isSymbolicLink()) throw new Error('RELEASE_LINK_REJECTED');
    for (const name of (await readdir(folder)).sort()) {
      const path = join(folder, name);
      const info = await lstat(path);
      if (info.isSymbolicLink()) throw new Error('RELEASE_LINK_REJECTED');
      if (info.isDirectory()) await visit(path);
      else if (info.isFile()) {
        const name = relative(root, path).split(sep).join('/');
        const key = name.toLowerCase();
        if (names.has(key)) throw new Error('RELEASE_DUPLICATE_FILE');
        names.add(key);
        files.push({ path: name, size: info.size, sha256: await digestReleaseFile(path, info) });
      } else throw new Error('RELEASE_FILE_TYPE_REJECTED');
    }
    if (!sameDirectory(before, await lstat(folder))) throw new Error('RELEASE_DIRECTORY_CHANGED');
  }
  await visit(root);
  return files;
}
