import { execFile } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { isAbsolute, join, relative, sep } from 'node:path';
import { promisify } from 'node:util';
import { assertWorkspaceDirectoryIdentity, captureWorkspaceDirectoryIdentity, type WorkspaceDirectoryIdentity } from './workspace-boundary.js';
import { assertDirectGitMetadata } from './workspace-git-diff.js';
import { resolveWorkspaceGit } from './workspace-git-executable.js';

const execute = promisify(execFile);
const oid = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u;
const validBranch = (branch: string) => branch.length > 0 && branch.length <= 150 &&
  /^[a-zA-Z0-9_-][a-zA-Z0-9._/-]*$/u.test(branch) && !branch.includes('..') &&
  !branch.split('/').some(part => !part || part.startsWith('.') || part.endsWith('.') || part.endsWith('.lock'));
const inside = (root: string, candidate: string) => {
  const part = relative(root, candidate);
  return !part || (part !== '..' && !part.startsWith(`..${sep}`) && !isAbsolute(part));
};
type FetchBinding = { workspace: WorkspaceDirectoryIdentity; source: WorkspaceDirectoryIdentity;
  branch: string; workspaceHead: string; sourceHead: string; previous: string | null; targetRef: string; fingerprint: string };
export type LocalFetchPreview = { branch: string; workspaceHead: string; sourceHead: string; previous: string | null; targetRef: string; fingerprint: string };

/** One-use approvals bind the local source and destination identities and refs.
 * The configured source is supplied by the host, never by a request. */
export class WorkspaceLocalFetchApprovals {
  private readonly approvals = new Map<string, { projectId: string; taskId: string; binding: FetchBinding; expires: number; permissionRevision?: number }>();
  constructor(private readonly now: () => number = Date.now) {}
  issue(projectId: string, taskId: string, binding: FetchBinding, permissionRevision?: number) {
    for (const [id, item] of this.approvals) if (item.expires <= this.now()) this.approvals.delete(id);
    if (this.approvals.size >= 128) throw new Error('GIT_FETCH_APPROVAL_CAPACITY');
    const id = randomUUID(); this.approvals.set(id, { projectId, taskId, binding, expires: this.now() + 300_000, permissionRevision });
    return id;
  }
  consume(id: string, projectId: string, taskId: string, permissionRevision?: number) {
    const item = this.approvals.get(id);
    if (!item || item.projectId !== projectId || item.taskId !== taskId || item.expires <= this.now()) throw new Error('GIT_FETCH_APPROVAL_INVALID');
    if (item.permissionRevision !== permissionRevision) { this.approvals.delete(id); throw new Error('GIT_FETCH_APPROVAL_INVALID'); }
    this.approvals.delete(id); return item.binding;
  }
  revoke(id: string, projectId: string, taskId: string) {
    const item = this.approvals.get(id);
    return !!item && item.projectId === projectId && item.taskId === taskId && this.approvals.delete(id);
  }
}

/** Only ordinary local repositories with simple configuration are eligible.
 * No URL, transport helper, includes, filters, aliases or hooks are accepted. */
async function gitRunner(identity: WorkspaceDirectoryIdentity, signal: AbortSignal, hooks: string) {
  const executable = await resolveWorkspaceGit(identity.path, signal);
  return async (args: string[], missing = false): Promise<string | null> => {
    signal.throwIfAborted();
    try {
      return (await execute(executable, ['--no-pager', '--no-optional-locks', '--literal-pathspecs',
        '--git-dir=' + join(identity.path, '.git'), '--work-tree=' + identity.path,
        '-c', 'core.fsmonitor=false', '-c', `core.hooksPath=${hooks}`, '-c', 'gc.auto=0', ...args], {
        cwd: hooks, signal, timeout: 30_000, maxBuffer: 128 * 1024, windowsHide: true,
        env: { PATH: process.env.PATH ?? '', SystemRoot: process.env.SystemRoot ?? '', TEMP: process.env.TEMP ?? '', TMP: process.env.TMP ?? '',
          GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: process.platform === 'win32' ? 'NUL' : '/dev/null',
          GIT_TERMINAL_PROMPT: '0', GIT_NO_LAZY_FETCH: '1', GIT_NO_REPLACE_OBJECTS: '1', GIT_ATTR_NOSYSTEM: '1',
          GIT_ALLOW_PROTOCOL: 'file', GIT_PROTOCOL_FROM_USER: '0' }
      })).stdout.trim();
    } catch (error) {
      signal.throwIfAborted();
      if (missing && (error as { code?: unknown }).code === 1) return null;
      throw new Error('WORKSPACE_GIT_UNAVAILABLE');
    }
  };
}

async function validateConfig(git: Awaited<ReturnType<typeof gitRunner>>) {
  const config = await git(['config', '--local', '--no-includes', '--null', '--list']);
  for (const item of (config ?? '').split('\0')) {
    const key = item.split('\n', 1)[0]!.toLowerCase();
    if (key && !/^(?:core\.(?:repositoryformatversion|filemode|bare|logallrefupdates|ignorecase|precomposeunicode|symlinks)|user\.(?:name|email)|branch\.[a-z0-9._/-]+\.(?:remote|merge)|remote\.[a-z0-9_-]+\.(?:url|fetch))$/u.test(key)) {
      throw new Error('GIT_FETCH_CONFIG_UNSAFE');
    }
  }
}

async function inspectBinding(workspace: WorkspaceDirectoryIdentity, sourcePath: string | undefined,
  signal: AbortSignal, hooks: string): Promise<FetchBinding> {
  if (!sourcePath || !isAbsolute(sourcePath)) throw new Error('GIT_LOCAL_SOURCE_UNCONFIGURED');
  // Reject UNC paths, device namespaces and network-style paths before any
  // filesystem call. Mapped drive letters still require host-side trust.
  if (/^[\\/]{2}/u.test(sourcePath) || (process.platform === 'win32' && !/^[a-zA-Z]:[\\/]/u.test(sourcePath))) {
    throw new Error('GIT_LOCAL_SOURCE_UNSAFE');
  }
  const source = await captureWorkspaceDirectoryIdentity(sourcePath);
  if (!source || inside(workspace.path, source.path) || inside(source.path, workspace.path)) throw new Error('GIT_LOCAL_SOURCE_UNSAFE');
  for (const identity of [workspace, source]) {
    await assertWorkspaceDirectoryIdentity(identity); await assertDirectGitMetadata(identity, signal);
  }
  const local = await gitRunner(workspace, signal, hooks), remote = await gitRunner(source, signal, hooks);
  await validateConfig(local); await validateConfig(remote);
  const ref = await local(['symbolic-ref', '--quiet', 'HEAD'], true);
  const branch = ref?.startsWith('refs/heads/') ? ref.slice(11) : '';
  if (!validBranch(branch)) throw new Error('GIT_FETCH_BRANCH_UNSUPPORTED');
  const workspaceHead = await local(['rev-parse', '--verify', 'HEAD^{commit}']);
  const sourceHead = await remote(['rev-parse', '--verify', `refs/heads/${branch}^{commit}`]);
  const targetRef = `refs/remotes/echa-local/${branch}`;
  const previous = await local(['rev-parse', '--verify', '--quiet', targetRef], true);
  if (!workspaceHead || !oid.test(workspaceHead) || !sourceHead || !oid.test(sourceHead) || (previous !== null && !oid.test(previous))) throw new Error('WORKSPACE_GIT_UNAVAILABLE');
  const fields = { workspace: { ...workspace }, source, branch, workspaceHead, sourceHead, previous, targetRef };
  const fingerprint = createHash('sha256').update(JSON.stringify(fields)).digest('hex');
  return { ...fields, fingerprint };
}

async function withHooks<T>(operation: (hooks: string) => Promise<T>): Promise<T> {
  const hooks = await mkdtemp(join(tmpdir(), 'echa-git-fetch-'));
  try { return await operation(hooks); } finally { await rm(hooks, { recursive: true, force: true, maxRetries: 4, retryDelay: 100 }); }
}

export async function prepareWorkspaceLocalFetch(workspace: WorkspaceDirectoryIdentity, sourcePath: string | undefined,
  signal: AbortSignal): Promise<{ preview: LocalFetchPreview; binding: FetchBinding }> {
  return withHooks(async hooks => {
    const binding = await inspectBinding(workspace, sourcePath, signal, hooks);
    const { branch, workspaceHead, sourceHead, previous, targetRef, fingerprint } = binding;
    return { preview: { branch, workspaceHead, sourceHead, previous, targetRef, fingerprint }, binding };
  });
}

/** Fetch objects from the configured local repository only, then CAS-update
 * the dedicated tracking ref. The working tree and index are never checked out. */
export async function executeWorkspaceLocalFetch(binding: FetchBinding, sourcePath: string | undefined, signal: AbortSignal,
  authorizeWrite: () => void = () => {}) {
  return withHooks(async hooks => {
    const fresh = await inspectBinding(binding.workspace, sourcePath, signal, hooks);
    if (fresh.fingerprint !== binding.fingerprint) throw new Error('GIT_FETCH_APPROVAL_STALE');
    const git = await gitRunner(binding.workspace, signal, hooks);
    // Fetch itself writes objects, even without a refspec. Recheck permission
    // immediately before dispatch as well as before publishing the ref.
    authorizeWrite();
    signal.throwIfAborted();
    await git(['fetch', '--no-tags', '--no-recurse-submodules', '--no-write-fetch-head', '--no-auto-maintenance',
      '--no-prune', '--no-prune-tags', '--refmap=', '--', join(binding.source.path, '.git'), binding.sourceHead]);
    await assertWorkspaceDirectoryIdentity(binding.workspace);
    await assertWorkspaceDirectoryIdentity(binding.source);
    await assertDirectGitMetadata(binding.workspace, signal);
    const latest = await inspectBinding(binding.workspace, sourcePath, signal, hooks);
    if (latest.fingerprint !== binding.fingerprint) throw new Error('GIT_FETCH_APPROVAL_STALE');
    // Permissions can change while Git transfers objects. Recheck before the
    // only ref mutation, outside the uncertain-outcome catch below.
    authorizeWrite();
    signal.throwIfAborted();
    // CAS prevents overwriting a tracking ref changed by another process.
    // If update-ref fails or is interrupted, callers must inspect the ref.
    try {
      await git(['update-ref', '-m', 'ECHA local fetch', binding.targetRef, binding.sourceHead,
        binding.previous ?? '0'.repeat(binding.sourceHead.length)]);
    } catch { return { status: 'uncertain' as const }; }
    return { status: 'updated' as const, head: binding.sourceHead };
  });
}
