import { lstat, readdir } from 'node:fs/promises';

/** Recheck the filesystem observations after all package audits. This detects
 * ordinary replacement and mutation during verification; it is not an atomic
 * filesystem snapshot and cannot protect a package modified after return. */
export async function checkReleaseSnapshot(files, directories) {
  const changed = () => new Error('RELEASE_SNAPSHOT_CHANGED');
  const same = (a, b) => !b.isSymbolicLink() && a.isFile() === b.isFile() && a.isDirectory() === b.isDirectory() &&
    a.dev === b.dev && a.ino === b.ino && a.size === b.size && a.mtimeMs === b.mtimeMs && a.ctimeMs === b.ctimeMs;
  try {
    for (const { path, stat } of files) if (!same(stat, await lstat(path))) throw changed();
    for (const { path, stat, names } of directories) {
      if (!same(stat, await lstat(path))) throw changed();
      const current = (await readdir(path)).sort();
      if (current.length !== names.length || current.some((name, index) => name !== names[index]) ||
          !same(stat, await lstat(path))) throw changed();
    }
  } catch { throw changed(); }
}
