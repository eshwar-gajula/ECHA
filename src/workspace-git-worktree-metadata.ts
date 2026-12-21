import { lstat, readdir, realpath, stat } from 'node:fs/promises';
import { join } from 'node:path';
import type { WorkspaceDirectoryIdentity } from './workspace-boundary.js';

/** Reject redirected worktree administration files before Git lists worktrees. */
export async function assertWorktreeMetadata(identity: WorkspaceDirectoryIdentity, signal: AbortSignal) {
  const root = join(identity.path, '.git', 'worktrees');
  const queue = [root];
  let count = 0;
  while (queue.length) {
    signal.throwIfAborted();
    const path = queue.pop()!;
    const entry = await lstat(path, { bigint: true }).catch(error => {
      if (path === root && (error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
      throw new Error('WORKSPACE_GIT_UNAVAILABLE');
    });
    if (!entry) continue;
    if (entry.isSymbolicLink() || (!entry.isDirectory() && (!entry.isFile() || entry.nlink !== 1n))) throw new Error('WORKSPACE_GIT_UNAVAILABLE');
    // Windows can expand short paths during realpath. Compare identities.
    const canonical = await realpath(path).catch(() => '');
    const resolved = canonical ? await stat(canonical, { bigint: true }).catch(() => undefined) : undefined;
    if (!resolved || resolved.dev !== entry.dev || resolved.ino !== entry.ino) throw new Error('WORKSPACE_GIT_UNAVAILABLE');
    if (entry.isDirectory()) {
      const names = await readdir(path).catch(() => { throw new Error('WORKSPACE_GIT_UNAVAILABLE'); });
      count += names.length;
      if (count > 4096) throw new Error('WORKSPACE_GIT_UNAVAILABLE');
      for (const name of names) queue.push(join(path, name));
    }
  }
}
