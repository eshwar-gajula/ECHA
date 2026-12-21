import { execFile } from 'node:child_process';
import { realpath, stat } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { assertWorkspaceDirectoryIdentity, type WorkspaceDirectoryIdentity } from './workspace-boundary.js';
import { containsLikelySecretContent } from './workspace-policy.js';
import { assertDirectGitMetadata } from './workspace-git-diff.js';
import { resolveWorkspaceGit } from './workspace-git-executable.js';

const execute = promisify(execFile);
export type WorkspaceGitContext = { available: boolean; branch: string | null; commit: string | null };

export function workspaceDisplayName(identity: WorkspaceDirectoryIdentity): string {
  const name = basename(identity.path);
  return name.length > 0 && name.length <= 100 && /^[\p{L}\p{N} ._-]+$/u.test(name) && !containsLikelySecretContent(name)
    ? name : 'Task workspace';
}

/** Read only repository metadata from the exact authorized workspace root. */
export async function workspaceGitContext(identity: WorkspaceDirectoryIdentity, signal: AbortSignal): Promise<WorkspaceGitContext> {
  const unavailable: WorkspaceGitContext = { available: false, branch: null, commit: null };
  await assertWorkspaceDirectoryIdentity(identity);
  const git = async (executable: string, args: string[]) => (await execute(executable, ['--no-pager', '--no-optional-locks',
    '--git-dir=' + join(identity.path, '.git'), '--work-tree=' + identity.path, '-c', 'core.fsmonitor=false', ...args], {
    cwd: identity.path, signal, timeout: 5000, maxBuffer: 8192, windowsHide: true,
    env: { PATH: process.env.PATH ?? '', SystemRoot: process.env.SystemRoot ?? '', TEMP: process.env.TEMP ?? '', TMP: process.env.TMP ?? '',
      GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: process.platform === 'win32' ? 'NUL' : '/dev/null',
      GIT_TERMINAL_PROMPT: '0', GIT_NO_LAZY_FETCH: '1', GIT_NO_REPLACE_OBJECTS: '1' }
  })).stdout.trim();
  try {
    // Never let Git discover a parent repository or follow redirected metadata.
    await assertDirectGitMetadata(identity, signal);
    const executable = await resolveWorkspaceGit(identity.path, signal);
    const config = await git(executable, ['config', '--local', '--no-includes', '--null', '--list']);
    for (const item of config.split('\0')) {
      const key = item.split('\n', 1)[0]!.toLowerCase();
      if (/^(?:include\.|includeif\.|core\.worktree$|extensions\.)/u.test(key)) return unavailable;
    }
    const root = await realpath(resolve(await git(executable, ['rev-parse', '--show-toplevel'])));
    const rootIdentity = await stat(root, { bigint: true });
    if (!rootIdentity.isDirectory() || rootIdentity.dev.toString() !== identity.device || rootIdentity.ino.toString() !== identity.inode) return unavailable;
    const branch = await git(executable, ['rev-parse', '--abbrev-ref', 'HEAD']).catch(() => null);
    const commit = await git(executable, ['rev-parse', '--verify', 'HEAD']).catch(() => null);
    signal.throwIfAborted();
    await assertWorkspaceDirectoryIdentity(identity);
    return { available: true, branch: branch && branch.length <= 200 && !/[\x00-\x1f\x7f]/u.test(branch) && !containsLikelySecretContent(branch) ? branch : null,
      commit: commit && /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u.test(commit) ? commit : null };
  } catch (error) {
    signal.throwIfAborted();
    if (error instanceof Error && error.message === 'WORKSPACE_ROOT_CHANGED') throw error;
    return unavailable;
  }
}
