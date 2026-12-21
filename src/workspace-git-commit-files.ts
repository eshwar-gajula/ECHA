import { execFile } from 'node:child_process';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { assertWorkspaceDirectoryIdentity, type WorkspaceDirectoryIdentity } from './workspace-boundary.js';
import { assertDirectGitMetadata } from './workspace-git-diff.js';
import { resolveWorkspaceGit } from './workspace-git-executable.js';
import { containsLikelySecretContent, isPrivateWorkspacePath } from './workspace-policy.js';

const execute = promisify(execFile);
const oid = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u;

/** Inspect the first-parent change set of a commit in the most recent 1,000 reachable commits. */
export async function readWorkspaceGitCommitFiles(identity: WorkspaceDirectoryIdentity, signal: AbortSignal, commit: string, head: string) {
  if (!oid.test(commit) || !oid.test(head) || commit.length !== head.length) throw new Error('GIT_COMMIT_FILES_INVALID');
  signal.throwIfAborted();
  await assertWorkspaceDirectoryIdentity(identity);
  await assertDirectGitMetadata(identity, signal);
  const executable = await resolveWorkspaceGit(identity.path, signal);
  const git = async (args: string[]) => {
    try {
      const result = await execute(executable, ['--no-pager', '--no-optional-locks', '--literal-pathspecs',
        '--git-dir=' + join(identity.path, '.git'), '--work-tree=' + identity.path, '-c', 'core.fsmonitor=false', ...args], {
        cwd: identity.path, signal, timeout: 5000, maxBuffer: 256 * 1024, windowsHide: true, encoding: 'buffer',
        env: { PATH: process.env.PATH ?? '', SystemRoot: process.env.SystemRoot ?? '', TEMP: process.env.TEMP ?? '', TMP: process.env.TMP ?? '',
          GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: process.platform === 'win32' ? 'NUL' : '/dev/null',
          GIT_TERMINAL_PROMPT: '0', GIT_NO_LAZY_FETCH: '1', GIT_NO_REPLACE_OBJECTS: '1', GIT_ATTR_NOSYSTEM: '1' }
      });
      return new TextDecoder('utf-8', { fatal: true }).decode(result.stdout);
    } catch { signal.throwIfAborted(); throw new Error('WORKSPACE_GIT_UNAVAILABLE'); }
  };
  const config = await git(['config', '--local', '--no-includes', '--null', '--list']);
  if (config.split('\0').some(item => /^(?:include\.|includeif\.|core\.worktree$|extensions\.)/u.test(item.split('\n', 1)[0]!.toLowerCase()))) {
    throw new Error('WORKSPACE_GIT_UNAVAILABLE');
  }
  const currentHead = async () => (await git(['rev-parse', '--verify', 'HEAD^{commit}'])).trim();
  if (await currentHead() !== head) throw new Error('GIT_HISTORY_CHANGED');
  const reachable = (await git(['rev-list', '--max-count=1000', head, '--'])).trim().split('\n');
  if (!reachable.every(value => oid.test(value)) || !reachable.includes(commit)) throw new Error('GIT_COMMIT_NOT_IN_HISTORY');
  const lineage = (await git(['rev-list', '--parents', '--max-count=1', commit, '--'])).trim().split(' ');
  if (lineage[0] !== commit || lineage.length > 33 || lineage.some(value => !oid.test(value))) throw new Error('WORKSPACE_GIT_UNAVAILABLE');
  const parent = lineage[1] ?? null;
  const output = await git(['diff-tree', '--no-commit-id', '--name-status', '-z', '-r', '--no-renames', '--no-ext-diff', '--no-textconv',
    ...(parent ? [parent, commit] : ['--root', commit]), '--']);
  const fields = output.split('\0');
  if (fields.at(-1) === '') fields.pop();
  if (fields.length % 2 || fields.length > 40_000) throw new Error('WORKSPACE_GIT_UNAVAILABLE');
  const files: Array<{ path: string; status: 'A' | 'D' | 'M' | 'T' }> = [];
  let withheld = 0;
  for (let i = 0; i < fields.length; i += 2) {
    const status = fields[i]!, path = fields[i + 1]!;
    if (!['A', 'D', 'M', 'T'].includes(status)) throw new Error('WORKSPACE_GIT_UNAVAILABLE');
    if (!path || path.length > 1000 || /[\\:\x00-\x1f\x7f-\x9f]/u.test(path) ||
        path.split('/').some(part => !part || part === '.' || part === '..') || isPrivateWorkspacePath(path) ||
        containsLikelySecretContent(path) || files.length >= 256) { withheld++; continue; }
    files.push({ path, status: status as 'A' | 'D' | 'M' | 'T' });
  }
  await assertDirectGitMetadata(identity, signal);
  if (await currentHead() !== head) throw new Error('GIT_HISTORY_CHANGED');
  await assertWorkspaceDirectoryIdentity(identity);
  return { head, commit, firstParent: parent, files, withheld };
}
