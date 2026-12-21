import { execFile } from 'node:child_process';
import { lstat, readdir, realpath } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { assertWorkspaceDirectoryIdentity, type WorkspaceDirectoryIdentity } from './workspace-boundary.js';
import { assertDirectGitMetadata } from './workspace-git-diff.js';
import { resolveWorkspaceGit } from './workspace-git-executable.js';
import { containsLikelySecretContent } from './workspace-policy.js';

const execute = promisify(execFile);
const oid = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u;
export type WorkspaceGitWorktree = {
  number: number; current: boolean; head: string | null; branch: string | null;
  detached: boolean; bare: boolean; locked: boolean; prunable: boolean;
};
export type WorkspaceGitWorktrees = { worktrees: WorkspaceGitWorktree[]; truncated: boolean };

/** Git consults its worktree administration directory when listing. Reject
 * redirected metadata without following paths recorded inside its files. */
async function assertWorktreeMetadata(identity: WorkspaceDirectoryIdentity, signal: AbortSignal) {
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
    const canonical = await realpath(path).catch(() => '');
    if (process.platform === 'win32' ? canonical.toLowerCase() !== path.toLowerCase() : canonical !== path) throw new Error('WORKSPACE_GIT_UNAVAILABLE');
    if (entry.isDirectory()) {
      const names = await readdir(path).catch(() => { throw new Error('WORKSPACE_GIT_UNAVAILABLE'); });
      count += names.length;
      if (count > 4096) throw new Error('WORKSPACE_GIT_UNAVAILABLE');
      for (const name of names) queue.push(join(path, name));
    }
  }
}

/** Parse the NUL-delimited porcelain format. Paths and lock reasons never leave
 * the server. Numbers are display ordinals for this response, not capabilities. */
export function parseWorkspaceGitWorktrees(output: string, workspace: string): WorkspaceGitWorktrees {
  const records = output.split('\0\0').filter(Boolean);
  if (!records.length || records.length > 4096) throw new Error('WORKSPACE_GIT_UNAVAILABLE');
  const worktrees: WorkspaceGitWorktree[] = [];
  for (const record of records) {
    const fields = record.split('\0').filter(Boolean);
    const path = fields[0]?.startsWith('worktree ') ? fields[0].slice(9) : '';
    if (!path || !fields.every(field => !/[\r\n]/u.test(field))) throw new Error('WORKSPACE_GIT_UNAVAILABLE');
    const headField = fields.find(field => field.startsWith('HEAD '))?.slice(5) ?? '';
    const branchField = fields.find(field => field.startsWith('branch '))?.slice(7) ?? '';
    if (headField && !oid.test(headField)) throw new Error('WORKSPACE_GIT_UNAVAILABLE');
    const branch = branchField.startsWith('refs/heads/') ? branchField.slice(11) : '';
    const safeBranch = branch.length > 0 && branch.length <= 200 && /^[\p{L}\p{N}._/-]+$/u.test(branch) && !containsLikelySecretContent(branch);
    const current = process.platform === 'win32' ? resolve(path).toLowerCase() === resolve(workspace).toLowerCase() : resolve(path) === resolve(workspace);
    worktrees.push({ number: worktrees.length + 1, current, head: headField && !/^0+$/u.test(headField) ? headField : null,
      branch: safeBranch ? branch : null, detached: fields.includes('detached'), bare: fields.includes('bare'),
      locked: fields.some(field => field === 'locked' || field.startsWith('locked ')),
      prunable: fields.some(field => field === 'prunable' || field.startsWith('prunable ')) });
  }
  return { worktrees: worktrees.slice(0, 128), truncated: worktrees.length > 128 };
}

/** Inspect the registered worktree inventory without opening another worktree. */
export async function inspectWorkspaceGitWorktrees(identity: WorkspaceDirectoryIdentity, signal: AbortSignal): Promise<WorkspaceGitWorktrees> {
  await assertWorkspaceDirectoryIdentity(identity);
  await assertDirectGitMetadata(identity, signal);
  await assertWorktreeMetadata(identity, signal);
  const executable = await resolveWorkspaceGit(identity.path, signal);
  const git = async (args: string[]) => {
    signal.throwIfAborted();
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
  const config = await git(['config', '--local', '--no-includes', '--null', '--list']);
  for (const item of config.split('\0')) {
    if (/^(?:include\.|includeif\.|core\.worktree$|extensions\.)/u.test(item.split('\n', 1)[0]!.toLowerCase())) throw new Error('WORKSPACE_GIT_UNAVAILABLE');
  }
  const result = parseWorkspaceGitWorktrees(await git(['worktree', 'list', '--porcelain', '-z']), identity.path);
  await assertWorktreeMetadata(identity, signal);
  await assertDirectGitMetadata(identity, signal);
  await assertWorkspaceDirectoryIdentity(identity);
  return result;
}
