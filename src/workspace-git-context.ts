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
  const git = async (executable: string, args: string[], allowMissing = false): Promise<string | null> => {
    try { return (await execute(executable, ['--no-pager', '--no-optional-locks',
    '--git-dir=' + join(identity.path, '.git'), '--work-tree=' + identity.path, '-c', 'core.fsmonitor=false', ...args], {
    cwd: identity.path, signal, timeout: 5000, maxBuffer: 8192, windowsHide: true,
    env: { PATH: process.env.PATH ?? '', SystemRoot: process.env.SystemRoot ?? '', TEMP: process.env.TEMP ?? '', TMP: process.env.TMP ?? '',
      GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: process.platform === 'win32' ? 'NUL' : '/dev/null',
      GIT_TERMINAL_PROMPT: '0', GIT_NO_LAZY_FETCH: '1', GIT_NO_REPLACE_OBJECTS: '1' }
    })).stdout.trim(); }
    catch (error) {
      signal.throwIfAborted();
      if (allowMissing && (error as { code?: unknown }).code === 1) return null;
      throw error;
    }
  };
  try {
    // Never let Git discover a parent repository or follow redirected metadata.
    await assertDirectGitMetadata(identity, signal);
    const executable = await resolveWorkspaceGit(identity.path, signal);
    const config = await git(executable, ['config', '--local', '--no-includes', '--null', '--list']);
    for (const item of (config ?? '').split('\0')) {
      const key = item.split('\n', 1)[0]!.toLowerCase();
      if (/^(?:include\.|includeif\.|core\.worktree$|extensions\.)/u.test(key)) return unavailable;
    }
    const root = await realpath(resolve((await git(executable, ['rev-parse', '--show-toplevel']))!));
    const rootIdentity = await stat(root, { bigint: true });
    if (!rootIdentity.isDirectory() || rootIdentity.dev.toString() !== identity.device || rootIdentity.ino.toString() !== identity.inode) return unavailable;
    const readRefs = async () => {
      // symbolic-ref distinguishes detached HEAD from a branch named HEAD,
      // and also works for an unborn branch before the first commit.
      const ref = await git(executable, ['symbolic-ref', '--quiet', 'HEAD'], true);
      const commit = await git(executable, ['rev-parse', '--verify', '--quiet', 'HEAD^{commit}'], true);
      const branch = ref?.startsWith('refs/heads/') ? ref.slice(11) : null;
      return {
        branch: branch && branch.length <= 200 && /^[\p{L}\p{N}._/-]+$/u.test(branch) && !containsLikelySecretContent(branch) ? branch : null,
        commit: commit && /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u.test(commit) ? commit : null
      };
    };
    const refs = await readRefs();
    await assertDirectGitMetadata(identity, signal);
    if (JSON.stringify(await readRefs()) !== JSON.stringify(refs)) return unavailable;
    signal.throwIfAborted();
    await assertWorkspaceDirectoryIdentity(identity);
    return { available: true, ...refs };
  } catch (error) {
    signal.throwIfAborted();
    if (error instanceof Error && error.message === 'WORKSPACE_ROOT_CHANGED') throw error;
    return unavailable;
  }
}
