import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { createHash } from 'node:crypto';
import type { BigIntStats } from 'node:fs';
import { lstat, mkdir, mkdtemp, open, readFile, readdir, realpath, rename, rm, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import type { NativeWorkspaceAddon, NativeWorkspaceRoot } from './native-workspace.js';
import type { Store } from './storage.js';
import { assertWorkspaceDirectoryIdentity, type WorkspaceDirectoryIdentity } from './workspace-boundary.js';
import { prepareWorkspaceGitCommit } from './workspace-git-prepare.js';
import { containsLikelySecretContent } from './workspace-policy.js';
import { assertProjectCapability, getProjectPermissions } from './project-permissions.js';
import { resolveWorkspaceGit } from './workspace-git-executable.js';

const executeFile = promisify(execFile);
const APPROVAL_LIFETIME = 300_000;
type Prepared = Awaited<ReturnType<typeof prepareWorkspaceGitCommit>>;
type Approval = {
  projectId: string; taskId: string; identity: WorkspaceDirectoryIdentity;
  patchIds: string[]; fingerprint: string; message: string; expiresAt: number; permissionRevision?: number;
};

/** Approvals are process-local, expire, and are consumed before any execution begins. */
export class WorkspaceGitCommitApprovals {
  private readonly approvals = new Map<string, Approval>();
  constructor(private readonly now: () => number = Date.now) {}
  issue(input: Omit<Approval, 'expiresAt'>): string {
    if (!validCommitMessage(input.message) || !/^[a-f0-9]{64}$/u.test(input.fingerprint)) throw new Error('INVALID_GIT_APPROVAL');
    for (const [id, approval] of this.approvals) if (approval.expiresAt <= this.now()) this.approvals.delete(id);
    if (this.approvals.size >= 128) throw new Error('GIT_APPROVAL_CAPACITY');
    const id = randomUUID();
    this.approvals.set(id, { ...input, identity: { ...input.identity }, patchIds: [...input.patchIds], expiresAt: this.now() + APPROVAL_LIFETIME });
    return id;
  }
  consume(id: string, projectId: string, taskId: string, permissionRevision?: number): Approval {
    const approval = this.approvals.get(id);
    if (!approval || approval.projectId !== projectId || approval.taskId !== taskId || approval.expiresAt <= this.now()) throw new Error('GIT_APPROVAL_INVALID');
    if (approval.permissionRevision !== permissionRevision) { this.approvals.delete(id); throw new Error('GIT_APPROVAL_INVALID'); }
    this.approvals.delete(id);
    return approval;
  }
  revoke(id: string, projectId: string, taskId: string): boolean {
    const approval = this.approvals.get(id);
    if (!approval || approval.projectId !== projectId || approval.taskId !== taskId) return false;
    return this.approvals.delete(id);
  }
}

export function validCommitMessage(value: unknown): value is string {
  return typeof value === 'string' && value.length >= 1 && value.length <= 200 && value === value.trim() &&
    !/[\x00-\x1f\x7f-\x9f]/u.test(value) && !containsLikelySecretContent(value);
}

async function optionalStat(path: string) {
  try { return await lstat(path, { bigint: true }); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined; throw error; }
}

/** Refuse redirected Git metadata and executable local configuration. */
async function validateGitDirectory(identity: WorkspaceDirectoryIdentity, branch?: string) {
  await assertWorkspaceDirectoryIdentity(identity);
  const dir = join(identity.path, '.git');
  const root = await optionalStat(dir);
  if (!root?.isDirectory() || root.isSymbolicLink()) throw new Error('GIT_METADATA_UNSAFE');
  const canonical = await realpath(dir);
  if ((process.platform === 'win32' ? canonical.toLowerCase() !== dir.toLowerCase() : canonical !== dir)) throw new Error('GIT_METADATA_UNSAFE');
  const validate = async (path: string, directory: boolean) => {
    const entry = await optionalStat(path);
    if (entry && (entry.isSymbolicLink() || (directory ? !entry.isDirectory() : !entry.isFile() || entry.nlink !== 1n))) {
      throw new Error('GIT_METADATA_UNSAFE');
    }
  };
  for (const name of ['config', 'HEAD', 'index', 'packed-refs']) await validate(join(dir, name), false);
  for (const name of ['objects', 'refs', 'logs', 'info']) await validate(join(dir, name), true);
  await validate(join(dir, 'logs', 'HEAD'), false);
  for (const name of ['commondir', 'config.worktree', 'objects/info/alternates', 'objects/info/http-alternates', 'info/grafts']) {
    if (await optionalStat(join(dir, ...name.split('/')))) throw new Error('GIT_METADATA_UNSAFE');
  }
  await validate(join(dir, 'objects', 'info'), true);
  await validate(join(dir, 'objects', 'pack'), true);
  // Only existing fan-out directories need validation. Git may create new ones
  // below the validated objects directory while writing the approved objects.
  for (const name of await readdir(join(dir, 'objects'))) {
    if (/^[a-f0-9]{2}$/u.test(name)) await validate(join(dir, 'objects', name), true);
  }
  if (branch) {
    const parts = branch.split('/');
    if (parts[0] !== 'refs' || parts[1] !== 'heads' || parts.length < 3 ||
        parts.some(part => !/^[a-zA-Z0-9_-][a-zA-Z0-9._-]*$/u.test(part) || part.includes('..') || part.endsWith('.') || part.endsWith('.lock'))) throw new Error('GIT_METADATA_UNSAFE');
    for (const base of [dir, join(dir, 'logs')]) {
      for (let n = 1; n < parts.length; n++) await validate(join(base, ...parts.slice(0, n)), true);
      await validate(join(base, ...parts), false);
    }
  }
  return dir;
}

/**
 * Execute an approved immutable patch set with a private index and a compare-and-swap ref update.
 * Git cannot atomically update a ref and the real index together. Any failure after attempting
 * the ref update is returned as uncertain and must be reconciled by inspecting Git.
 */
export async function executeWorkspaceGitCommit(store: Store, approval: Approval, identity: WorkspaceDirectoryIdentity,
  capability: NativeWorkspaceRoot, addon: NativeWorkspaceAddon, signal: AbortSignal,
  testHooks?: { beforeRefUpdate?: () => Promise<void>; afterRefUpdate?: () => Promise<void> }) {
  if (identity.path !== approval.identity.path || identity.device !== approval.identity.device || identity.inode !== approval.identity.inode) {
    throw new Error('GIT_APPROVAL_WORKSPACE_CHANGED');
  }
  if (!validCommitMessage(approval.message)) throw new Error('INVALID_GIT_APPROVAL');
  const assertApprovalPermission = () => {
    assertProjectCapability(store.db, approval.projectId, 'workspace.write');
    if (approval.permissionRevision !== undefined && getProjectPermissions(store.db, approval.projectId)?.revision !== approval.permissionRevision) {
      throw new Error('GIT_APPROVAL_STALE');
    }
  };
  assertApprovalPermission();
  signal.throwIfAborted();
  const gitDir = await validateGitDirectory(identity);
  const executable = await resolveWorkspaceGit(identity.path, signal);
  const scratch = await mkdtemp(join(tmpdir(), 'echa-git-'));
  const hooks = join(scratch, 'hooks');
  const privateIndex = join(scratch, 'index');
  const indexPath = join(gitDir, 'index');
  const lockPath = join(gitDir, 'index.lock');
  let lock: Awaited<ReturnType<typeof open>> | undefined;
  let lockIdentity: BigIntStats | undefined;
  let refAttempted = false;
  let commit: string | undefined;
  const git = async (args: string[], cancellable = true) => {
    if (['hash-object', 'update-index', 'write-tree', 'commit-tree', 'update-ref'].includes(args[0] ?? '')) {
      assertApprovalPermission();
    }
    try {
      return (await executeFile(executable, ['--no-pager', '--no-optional-locks', '--literal-pathspecs',
        '--git-dir=' + gitDir, '--work-tree=' + identity.path,
        '-c', 'core.fsmonitor=false', '-c', `core.hooksPath=${hooks}`, '-c', 'core.logAllRefUpdates=false',
        '-c', 'commit.gpgSign=false', '-c', 'core.splitIndex=false', ...args], {
        cwd: identity.path, ...(cancellable ? { signal } : {}), timeout: 30_000, maxBuffer: 256 * 1024, windowsHide: true,
        env: { PATH: process.env.PATH ?? '', SystemRoot: process.env.SystemRoot ?? '', TEMP: process.env.TEMP ?? '', TMP: process.env.TMP ?? '',
          GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: process.platform === 'win32' ? 'NUL' : '/dev/null',
          GIT_TERMINAL_PROMPT: '0', GIT_NO_LAZY_FETCH: '1', GIT_NO_REPLACE_OBJECTS: '1', GIT_ATTR_NOSYSTEM: '1',
          GIT_INDEX_FILE: privateIndex, GIT_AUTHOR_NAME: 'ECHA Agent', GIT_AUTHOR_EMAIL: 'echa@localhost',
          GIT_COMMITTER_NAME: 'ECHA Agent', GIT_COMMITTER_EMAIL: 'echa@localhost' }
      })).stdout;
    } catch { if (cancellable) signal.throwIfAborted(); throw new Error('GIT_EXECUTION_FAILED'); }
  };
  const ownedLock = async () => {
    const current = await optionalStat(lockPath);
    return !!current && !!lockIdentity && current.dev === lockIdentity.dev && current.ino === lockIdentity.ino && current.isFile() && !current.isSymbolicLink();
  };
  try {
    await mkdir(hooks, { mode: 0o700 });
    // Initial preparation rejects unsafe local Git configuration before any Git writes.
    const prepare = () => prepareWorkspaceGitCommit(store, approval.projectId, approval.taskId, identity, capability, addon, approval.patchIds, signal);
    const initial = await prepare();
    if (initial.fingerprint !== approval.fingerprint) throw new Error('GIT_APPROVAL_STALE');
    const branch = (await git(['symbolic-ref', '--quiet', 'HEAD'])).trim();
    if (branch !== `refs/heads/${initial.branch}`) throw new Error('GIT_APPROVAL_STALE');
    await validateGitDirectory(identity, branch);
    assertApprovalPermission();
    try { lock = await open(lockPath, 'wx', 0o600); lockIdentity = await lock.stat({ bigint: true }); }
    catch { throw new Error('GIT_INDEX_LOCKED'); }
    const existing = await optionalStat(indexPath);
    if (!existing?.isFile() || existing.isSymbolicLink() || existing.nlink !== 1n || existing.size > 16_777_216n) throw new Error('GIT_METADATA_UNSAFE');
    const originalIndex = await readFile(indexPath);
    if (originalIndex.byteLength > 16_777_216) throw new Error('GIT_METADATA_UNSAFE');
    await writeFile(privateIndex, originalIndex, { mode: 0o600, flag: 'wx' });
    // Check the locked index, independently of status output and without invoking external diff drivers.
    try { await git(['diff-index', '--cached', '--quiet', '--ignore-submodules=none', '--no-ext-diff', '--no-textconv', initial.head, '--']); }
    catch { signal.throwIfAborted(); throw new Error('GIT_INDEX_NOT_CLEAN'); }
    for (const [index, file] of initial.files.entries()) {
      const patch = store.getPatchProposal(approval.projectId, file.patchId);
      if (!patch || patch.taskId !== approval.taskId || patch.state !== 'applied') throw new Error('GIT_APPROVAL_STALE');
      if (createHash('sha256').update(patch.newContent).digest('hex') !== file.updatedSha256) throw new Error('GIT_APPROVAL_STALE');
      const record = (await git(['ls-tree', '-z', initial.head, '--', file.path]));
      const match = /^(100644|100755) blob [a-f0-9]{40}(?:[a-f0-9]{24})?\t([^\0]+)\0$/u.exec(record);
      if (patch.operation === 'create' ? record.length !== 0 : !match || match[2] !== file.path) throw new Error('GIT_METADATA_UNSAFE');
      const blobPath = join(scratch, `blob-${index}`);
      await writeFile(blobPath, patch.newContent, { mode: 0o600, flag: 'wx' });
      const blob = (await git(['hash-object', '-w', '--no-filters', '--', blobPath])).trim();
      if (!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u.test(blob)) throw new Error('GIT_EXECUTION_FAILED');
      await git(['update-index', '--add', '--cacheinfo', patch.operation === 'create' ? '100644' : match![1]!, blob, file.path]);
    }
    const tree = (await git(['write-tree'])).trim();
    if (!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u.test(tree)) throw new Error('GIT_EXECUTION_FAILED');
    commit = (await git(['commit-tree', tree, '-p', initial.head, '-m', approval.message])).trim();
    if (!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u.test(commit)) throw new Error('GIT_EXECUTION_FAILED');
    const final: Prepared = await prepare();
    if (final.fingerprint !== approval.fingerprint || (await git(['symbolic-ref', '--quiet', 'HEAD'])).trim() !== branch || !(await ownedLock())) {
      throw new Error('GIT_APPROVAL_STALE');
    }
    await validateGitDirectory(identity, branch);
    if (!(await readFile(indexPath)).equals(originalIndex)) throw new Error('GIT_INDEX_CHANGED');
    // Populate and flush our lock before advancing the ref. Rename is the index publication step.
    await lock.writeFile(await readFile(privateIndex));
    await lock.sync();
    signal.throwIfAborted();
    assertApprovalPermission();
    await testHooks?.beforeRefUpdate?.();
    refAttempted = true;
    await git(['update-ref', '--no-deref', '-m', 'ECHA approved checkpoint', branch, commit, initial.head], false);
    await testHooks?.afterRefUpdate?.();
    if ((await git(['symbolic-ref', '--quiet', 'HEAD'], false)).trim() !== branch ||
        !(await readFile(indexPath)).equals(originalIndex)) throw new Error('GIT_INDEX_CHANGED');
    await lock.close(); lock = undefined;
    if (!(await ownedLock())) throw new Error('GIT_INDEX_LOCK_LOST');
    // Once the ref has advanced, publish the matching index even if permission was
    // revoked. This completes the already-dispatched transaction consistently.
    await rename(lockPath, indexPath);
    return { status: 'committed' as const, commit };
  } catch (error) {
    if (refAttempted) return { status: 'uncertain' as const, ...(commit ? { commit } : {}) };
    throw error;
  } finally {
    if (lock) await lock.close().catch(() => {});
    if (await ownedLock().catch(() => false)) await unlink(lockPath).catch(() => {});
    await rm(scratch, { recursive: true, force: true }).catch(() => {});
  }
}
