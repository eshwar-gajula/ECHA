import { execFile } from 'node:child_process';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { assertWorkspaceDirectoryIdentity, type WorkspaceDirectoryIdentity } from './workspace-boundary.js';
import { assertDirectGitMetadata } from './workspace-git-diff.js';
import { containsLikelySecretContent } from './workspace-policy.js';
import { resolveWorkspaceGit } from './workspace-git-executable.js';

const execute = promisify(execFile);
const oid = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u;
// ISO 8601 permits both Z and numeric offsets for UTC. Git builds can
// represent the zero offset differently across platforms.
export function isGitHistoryDate(value: string): boolean {
  return /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:Z|[+-]\d\d:\d\d)$/u.test(value);
}
export const GIT_HISTORY_PAGE_SIZE = 20;
export const GIT_HISTORY_MAX_OFFSET = 980;

export type WorkspaceGitHistory = {
  head: string; commits: Array<{ hash: string; parents: string[]; author: string | null; date: string; subject: string | null }>;
  nextOffset: number | null;
};

/** Read bounded commit metadata from the task's direct repository, without invoking Git extensions. */
export async function readWorkspaceGitHistory(identity: WorkspaceDirectoryIdentity, signal: AbortSignal,
  offset = 0, expectedHead?: string): Promise<WorkspaceGitHistory> {
  if (!Number.isInteger(offset) || offset < 0 || offset > GIT_HISTORY_MAX_OFFSET || offset % GIT_HISTORY_PAGE_SIZE !== 0 ||
      (offset > 0 && !expectedHead) || (expectedHead !== undefined && !oid.test(expectedHead))) throw new Error('GIT_HISTORY_INVALID');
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
  await assertWorkspaceDirectoryIdentity(identity);
  await assertDirectGitMetadata(identity, signal);
  const config = await git(['config', '--local', '--no-includes', '--null', '--list']);
  for (const item of config.split('\0')) {
    if (/^(?:include\.|includeif\.|core\.worktree$|extensions\.)/u.test(item.split('\n', 1)[0]!.toLowerCase())) {
      throw new Error('WORKSPACE_GIT_UNAVAILABLE');
    }
  }
  const head = (await git(['rev-parse', '--verify', 'HEAD^{commit}'])).trim();
  if (!oid.test(head)) throw new Error('WORKSPACE_GIT_UNAVAILABLE');
  if (expectedHead && expectedHead !== head) throw new Error('GIT_HISTORY_CHANGED');
  // The extra record determines whether a further page exists. Disable notes, signatures and patch output explicitly.
  const output = await git(['log', '--no-color', '--encoding=UTF-8', '--no-show-signature', '--no-notes', '--no-decorate', '--no-patch', '--no-ext-diff', '--no-textconv',
    '--format=%H%x00%P%x00%an%x00%aI%x00%s', '-z', `--skip=${offset}`, `--max-count=${GIT_HISTORY_PAGE_SIZE + 1}`, head, '--']);
  const fields = output.split('\0');
  if (fields.at(-1) === '') fields.pop();
  if (fields.length % 5 !== 0 || fields.length > (GIT_HISTORY_PAGE_SIZE + 1) * 5) throw new Error('WORKSPACE_GIT_UNAVAILABLE');
  const commits: WorkspaceGitHistory['commits'] = [];
  const display = (value: string) => value.length > 300 || /[\x00-\x1f\x7f]/u.test(value) || containsLikelySecretContent(value) ? null : value;
  for (let i = 0; i < fields.length; i += 5) {
    const [hash, rawParents, author, date, subject] = fields.slice(i, i + 5) as [string, string, string, string, string];
    const parents = rawParents ? rawParents.split(' ') : [];
    if (!oid.test(hash) || parents.length > 32 || parents.some(parent => !oid.test(parent)) ||
        !isGitHistoryDate(date)) throw new Error('WORKSPACE_GIT_UNAVAILABLE');
    commits.push({ hash, parents, author: display(author), date, subject: display(subject) });
  }
  await assertDirectGitMetadata(identity, signal);
  if ((await git(['rev-parse', '--verify', 'HEAD^{commit}'])).trim() !== head) throw new Error('GIT_HISTORY_CHANGED');
  await assertWorkspaceDirectoryIdentity(identity);
  const more = commits.length > GIT_HISTORY_PAGE_SIZE;
  return { head, commits: commits.slice(0, GIT_HISTORY_PAGE_SIZE), nextOffset: more && offset < GIT_HISTORY_MAX_OFFSET ? offset + GIT_HISTORY_PAGE_SIZE : null };
}
