import { execFile } from 'node:child_process';
import { realpath, stat } from 'node:fs/promises';
import { isAbsolute, join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { assertWorkspaceDirectoryIdentity, type WorkspaceDirectoryIdentity } from './workspace-boundary.js';
import { containsLikelySecretContent, isPrivateWorkspacePath } from './workspace-policy.js';
import { assertDirectGitMetadata } from './workspace-git-diff.js';
import { resolveWorkspaceGit } from './workspace-git-executable.js';
import { assertWorktreeMetadata } from './workspace-git-worktree-metadata.js';

const execute = promisify(execFile);
export type WorkspaceGitStatus = {
  branch: string | null; head: string | null; branches: string[]; worktreeCount: number;
  entries: Array<{ path: string; index: string; working: string; conflict: boolean }>;
  conflicts: number; hiddenEntries: number; stagedEntries: number;
};

function safeRef(value: string): boolean {
  return value.length > 0 && value.length <= 200 && /^[\p{L}\p{N}._/-]+$/u.test(value) && !containsLikelySecretContent(value);
}

function safePath(path: string): boolean {
  return path.length > 0 && path.length <= 1000 && !isAbsolute(path) && !/[\\:\u0000-\u001f\u007f]/u.test(path) &&
    path.split('/').every(part => !!part && part !== '.' && part !== '..') && !isPrivateWorkspacePath(path) && !containsLikelySecretContent(path);
}

/** Parse NUL-delimited porcelain v1 with rename detection disabled. */
export function parseWorkspaceGitStatus(output: string): Pick<WorkspaceGitStatus, 'entries' | 'conflicts' | 'hiddenEntries' | 'stagedEntries'> {
  const entries: WorkspaceGitStatus['entries'] = [];
  let conflicts = 0, hiddenEntries = 0, stagedEntries = 0;
  for (const record of output.split('\0')) {
    if (!record) continue;
    if (!/^[ MADRCU?!]{2} /u.test(record)) throw new Error('WORKSPACE_GIT_STATUS_INVALID');
    const index = record[0]!, working = record[1]!, path = record.slice(3);
    if (index !== ' ' && index !== '?' && index !== '!') stagedEntries++;
    const conflict = ['DD', 'AU', 'UD', 'UA', 'DU', 'AA', 'UU'].includes(index + working);
    if (conflict) conflicts++;
    if (!safePath(path) || entries.length >= 256) { hiddenEntries++; continue; }
    entries.push({ path, index, working, conflict });
  }
  return { entries, conflicts, hiddenEntries, stagedEntries };
}

/** Inspect only the authorized repository. No shell, remote operations or writes are performed. */
export async function inspectWorkspaceGit(identity: WorkspaceDirectoryIdentity, signal: AbortSignal): Promise<WorkspaceGitStatus> {
  signal.throwIfAborted();
  await assertWorkspaceDirectoryIdentity(identity);
  await assertDirectGitMetadata(identity, signal);
  await assertWorktreeMetadata(identity, signal);
  const executable = await resolveWorkspaceGit(identity.path, signal);
  const git = async (args: string[]) => {
    try {
      return (await execute(executable, ['--no-pager', '--no-optional-locks', '--literal-pathspecs',
        '--git-dir=' + join(identity.path, '.git'), '--work-tree=' + identity.path, '-c', 'core.fsmonitor=false', ...args], {
        cwd: identity.path, signal, timeout: 5000, maxBuffer: 256 * 1024, windowsHide: true,
        env: { PATH: process.env.PATH ?? '', SystemRoot: process.env.SystemRoot ?? '', TEMP: process.env.TEMP ?? '', TMP: process.env.TMP ?? '',
          GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: process.platform === 'win32' ? 'NUL' : '/dev/null',
          GIT_TERMINAL_PROMPT: '0', GIT_NO_LAZY_FETCH: '1', GIT_NO_REPLACE_OBJECTS: '1', GIT_ATTR_NOSYSTEM: '1' }
      })).stdout;
    } catch { signal.throwIfAborted(); throw new Error('WORKSPACE_GIT_UNAVAILABLE'); }
  };
  // Status can execute configured clean filters. Reject includes, filters and
  // worktree-specific config before invoking it, even when they appear harmless.
  const config = await git(['config', '--local', '--no-includes', '--null', '--list']);
  for (const item of config.split('\0')) {
    const key = item.split('\n', 1)[0]!.toLowerCase();
    if (/^(?:filter\.|include\.|includeif\.|extensions\.|core\.worktree$)/u.test(key)) {
      throw new Error('WORKSPACE_GIT_UNSAFE_CONFIG');
    }
  }
  const root = await realpath(resolve((await git(['rev-parse', '--show-toplevel'])).trim())).catch(() => '');
  const rootIdentity = root ? await stat(root, { bigint: true }).catch(() => undefined) : undefined;
  if (!rootIdentity?.isDirectory() || rootIdentity.dev.toString() !== identity.device || rootIdentity.ino.toString() !== identity.inode) throw new Error('WORKSPACE_GIT_UNAVAILABLE');
  // Ignore submodule worktree dirt while retaining staged gitlink changes.
  // `all` also hides staged gitlinks and can make a dirty index appear clean.
  const status = parseWorkspaceGitStatus(await git(['-c', 'status.submoduleSummary=false', 'status', '--porcelain=v1', '-z', '--no-renames', '--untracked-files=all', '--ignore-submodules=dirty']));
  // --short is ambiguous when a tag and branch share a name. Git may return
  // "heads/main" for refs/heads/main in that case, breaking approval binding.
  const ref = (await git(['symbolic-ref', '--quiet', 'HEAD']).catch(() => '')).trim();
  const branch = ref.startsWith('refs/heads/') ? ref.slice(11) : '';
  const head = (await git(['rev-parse', '--verify', 'HEAD']).catch(() => '')).trim();
  const branches = (await git(['for-each-ref', '--count=128', '--format=%(refname)', 'refs/heads/']))
    .split(/\r?\n/u).filter(ref => ref.startsWith('refs/heads/')).map(ref => ref.slice(11)).filter(safeRef);
  // Recheck immediately before and after Git consults the administration tree.
  await assertWorktreeMetadata(identity, signal);
  const worktrees = (await git(['worktree', 'list', '--porcelain', '-z'])).split('\0').filter(value => value.startsWith('worktree '));
  await assertWorktreeMetadata(identity, signal);
  await assertDirectGitMetadata(identity, signal);
  await assertWorkspaceDirectoryIdentity(identity);
  signal.throwIfAborted();
  return { ...status, branch: safeRef(branch) ? branch : null, head: /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u.test(head) ? head : null,
    branches, worktreeCount: worktrees.length };
}
