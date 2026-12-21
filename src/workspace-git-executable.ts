import { access, realpath, stat } from 'node:fs/promises';
import { constants } from 'node:fs';
import { delimiter, isAbsolute, join, relative, sep } from 'node:path';

/** Resolve Git from absolute PATH directories, excluding the workspace itself.
 * Passing the resulting absolute executable to execFile avoids Windows current-directory search. */
export async function resolveWorkspaceGit(workspace: string, signal: AbortSignal): Promise<string> {
  const inside = (root: string, candidate: string) => {
    const rel = relative(root, candidate);
    return rel === '' || (rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
  };
  const canonicalWorkspace = await realpath(workspace).catch(() => { throw new Error('WORKSPACE_GIT_UNAVAILABLE'); });
  for (const directory of (process.env.PATH ?? '').split(delimiter)) {
    signal.throwIfAborted();
    if (!isAbsolute(directory)) continue;
    const candidate = await realpath(join(directory, process.platform === 'win32' ? 'git.exe' : 'git')).catch(() => null);
    if (!candidate || inside(canonicalWorkspace, candidate)) continue;
    const usable = await Promise.all([stat(candidate), access(candidate, constants.X_OK)]).then(([entry]) => entry.isFile(), () => false);
    if (usable) return candidate;
  }
  throw new Error('WORKSPACE_GIT_UNAVAILABLE');
}
