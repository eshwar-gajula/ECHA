import { execFile } from 'node:child_process';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { assertWorkspaceDirectoryIdentity, type WorkspaceDirectoryIdentity } from './workspace-boundary.js';
import { assertDirectGitMetadata } from './workspace-git-diff.js';
import { resolveWorkspaceGit } from './workspace-git-executable.js';
import { containsLikelySecretContent } from './workspace-policy.js';

const execute = promisify(execFile);
const oid = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u;
export type WorkspaceGitDivergence = {
  state: 'detached' | 'no-upstream' | 'tracking-missing' | 'ready';
  head: string; branch: string | null; upstream: string | null; upstreamHead: string | null;
  ahead: number | null; behind: number | null;
};

function safeRef(ref: string): boolean {
  return ref.length <= 200 && /^[\p{L}\p{N}._/-]+$/u.test(ref) && !ref.includes('..') && !ref.includes('//') &&
    !ref.endsWith('/') && !ref.endsWith('.') && !ref.split('/').some(part => !part || part.startsWith('.') || part.endsWith('.lock')) &&
    !containsLikelySecretContent(ref);
}

/** Compare local refs only. This does not contact, authenticate to, fetch from,
 * or push to any remote. Tracking refs may be stale until a separate fetch. */
export async function inspectWorkspaceGitDivergence(identity: WorkspaceDirectoryIdentity, signal: AbortSignal): Promise<WorkspaceGitDivergence> {
  await assertWorkspaceDirectoryIdentity(identity);
  await assertDirectGitMetadata(identity, signal);
  const executable = await resolveWorkspaceGit(identity.path, signal);
  const git = async (args: string[], allowMissing = false): Promise<string | null> => {
    signal.throwIfAborted();
    try {
      return (await execute(executable, ['--no-pager', '--no-optional-locks', '--literal-pathspecs',
        '--git-dir=' + join(identity.path, '.git'), '--work-tree=' + identity.path, '-c', 'core.fsmonitor=false', ...args], {
        cwd: identity.path, signal, timeout: 5000, maxBuffer: 64 * 1024, windowsHide: true,
        env: { PATH: process.env.PATH ?? '', SystemRoot: process.env.SystemRoot ?? '', TEMP: process.env.TEMP ?? '', TMP: process.env.TMP ?? '',
          GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: process.platform === 'win32' ? 'NUL' : '/dev/null',
          GIT_TERMINAL_PROMPT: '0', GIT_NO_LAZY_FETCH: '1', GIT_NO_REPLACE_OBJECTS: '1', GIT_ATTR_NOSYSTEM: '1', GIT_ALLOW_PROTOCOL: '' }
      })).stdout.trim();
    } catch (error) {
      signal.throwIfAborted();
      if (allowMissing && (error as { code?: unknown }).code === 1) return null;
      throw new Error('WORKSPACE_GIT_UNAVAILABLE');
    }
  };
  const config = await git(['config', '--local', '--no-includes', '--null', '--list']);
  for (const item of (config ?? '').split('\0')) {
    const key = item.split('\n', 1)[0]!.toLowerCase();
    if (/^(?:include\.|includeif\.|core\.worktree$|extensions\.|remote\..*\.promisor$)/u.test(key)) throw new Error('WORKSPACE_GIT_UNAVAILABLE');
  }
  const readRefs = async () => {
    const head = await git(['rev-parse', '--verify', 'HEAD^{commit}']);
    if (!head || !oid.test(head)) throw new Error('WORKSPACE_GIT_UNAVAILABLE');
    const ref = await git(['symbolic-ref', '--quiet', 'HEAD'], true);
    if (ref === null) return { head, branch: null, upstream: null, upstreamHead: null, state: 'detached' as const };
    if (!ref.startsWith('refs/heads/') || !safeRef(ref)) throw new Error('WORKSPACE_GIT_UNAVAILABLE');
    const branch = ref.slice(11);
    const fields = (await git(['for-each-ref', '--format=%(refname)%00%(upstream)', '--', ref]))?.split('\0') ?? [];
    const upstreamRef = fields[0] === ref ? fields[1] ?? '' : '';
    if (!upstreamRef) return { head, branch, upstream: null, upstreamHead: null, state: 'no-upstream' as const };
    if (!upstreamRef.startsWith('refs/remotes/') || !safeRef(upstreamRef)) throw new Error('WORKSPACE_GIT_UNAVAILABLE');
    const upstream = upstreamRef.slice(13);
    const upstreamHead = await git(['show-ref', '--verify', '--hash', '--quiet', upstreamRef], true);
    if (upstreamHead === null) return { head, branch, upstream, upstreamHead: null, state: 'tracking-missing' as const };
    const hash = await git(['rev-parse', '--verify', `${upstreamRef}^{commit}`]);
    if (!hash || !oid.test(hash)) throw new Error('WORKSPACE_GIT_UNAVAILABLE');
    return { head, branch, upstream, upstreamHead: hash, state: 'ready' as const };
  };
  const refs = await readRefs();
  let ahead: number | null = null, behind: number | null = null;
  if (refs.state === 'ready') {
    const counts = await git(['rev-list', '--left-right', '--count', `${refs.head}...${refs.upstreamHead}`]);
    const match = /^(\d+)\s+(\d+)$/u.exec(counts ?? '');
    if (!match || !Number.isSafeInteger(Number(match[1])) || !Number.isSafeInteger(Number(match[2]))) throw new Error('WORKSPACE_GIT_UNAVAILABLE');
    ahead = Number(match[1]); behind = Number(match[2]);
  }
  await assertDirectGitMetadata(identity, signal);
  if (JSON.stringify(await readRefs()) !== JSON.stringify(refs)) throw new Error('GIT_HISTORY_CHANGED');
  await assertWorkspaceDirectoryIdentity(identity);
  return { ...refs, ahead, behind };
}
