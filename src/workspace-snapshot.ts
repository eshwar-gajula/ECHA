import { createHash } from 'node:crypto';
import { listWorkspaceDirectory, readWorkspaceFile } from './workspace-browser.js';
import type { NativeWorkspaceAddon, NativeWorkspaceRoot } from './native-workspace.js';
import type { WorkspaceDirectoryIdentity } from './workspace-boundary.js';
import { isWorkspaceTestFixturePath } from './workspace-test-fixtures.js';

export type WorkspaceSnapshotKind = 'typescript' | 'node-tests' | 'symbols';
export type WorkspaceSnapshot = { files: Record<string, string>; count: number; truncated: boolean; fingerprint: string };

/** Capture exactly the bounded, policy-filtered inputs consumed by the corresponding runner. */
export async function captureWorkspaceSnapshot(identity: WorkspaceDirectoryIdentity, capability: NativeWorkspaceRoot,
  addon: NativeWorkspaceAddon, signal: AbortSignal, kind: WorkspaceSnapshotKind): Promise<WorkspaceSnapshot> {
  const files: Record<string, string> = Object.create(null) as Record<string, string>;
  const hashes: Array<[string, string]> = [];
  const directories = [''];
  let visited = 0, bytes = 0, truncated = false;
  while (directories.length && visited < 64 && hashes.length < 128 && bytes < 4 * 1024 * 1024) {
    signal.throwIfAborted();
    const page = await listWorkspaceDirectory(identity, capability, addon, directories.shift()!, signal);
    visited++; truncated ||= page.truncated;
    for (const entry of page.entries) {
      if (entry.kind === 'directory') {
        if (visited + directories.length < 64) directories.push(entry.path); else truncated = true;
        continue;
      }
      const relevant = kind === 'typescript' ? /\.(?:ts|tsx|mts|cts)$/iu.test(entry.path)
        : kind === 'symbols' ? /\.(?:js|jsx|mjs|cjs|ts|tsx|mts|cts)$/iu.test(entry.path)
        : /\.(?:js|mjs|cjs|ts|tsx|mts|cts)$/iu.test(entry.path) || isWorkspaceTestFixturePath(entry.path);
      if (!relevant) continue;
      if ((kind === 'node-tests' && !/^[a-zA-Z0-9_. /-]+$/u.test(entry.path)) || hashes.length >= 128 ||
          bytes + entry.size > 4 * 1024 * 1024 || entry.size > 65536) { truncated = true; continue; }
      try {
        const file = await readWorkspaceFile(identity, capability, addon, entry.path, signal);
        if (bytes + file.bytes > 4 * 1024 * 1024) { truncated = true; continue; }
        files[file.path] = file.text; hashes.push([file.path, file.sha256]); bytes += file.bytes;
      } catch { signal.throwIfAborted(); truncated = true; }
    }
  }
  if (directories.length) truncated = true;
  hashes.sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0);
  const fingerprint = createHash('sha256').update(JSON.stringify(['echa-snapshot-v2', kind, truncated, hashes])).digest('hex');
  return { files, count: hashes.length, truncated, fingerprint };
}
