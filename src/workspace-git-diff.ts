import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstat, readdir, realpath, stat } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { readWorkspaceFile, validateWorkspaceBrowserPath } from './workspace-browser.js';
import type { NativeWorkspaceAddon, NativeWorkspaceRoot } from './native-workspace.js';
import { assertWorkspaceDirectoryIdentity, type WorkspaceDirectoryIdentity } from './workspace-boundary.js';
import { containsLikelySecretContent } from './workspace-policy.js';
import { resolveWorkspaceGit } from './workspace-git-executable.js';
import { inspectWorkspaceGit } from './workspace-git-status.js';

const executeFile = promisify(execFile);

/** Git can redirect a worktree through a gitfile, commondir or object alternates.
 * Read-only inspection is restricted to an ordinary, directly owned .git tree. */
export async function assertDirectGitMetadata(identity: WorkspaceDirectoryIdentity, signal: AbortSignal): Promise<void> {
  await assertWorkspaceDirectoryIdentity(identity);
  const dir = join(identity.path, '.git');
  const inspect = async (path: string, directory: boolean, optional = false) => {
    const entry = await lstat(path, { bigint: true }).catch(error => {
      if (optional && (error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
      throw new Error('WORKSPACE_GIT_UNAVAILABLE');
    });
    if (!entry) return false;
    if (entry.isSymbolicLink() || (directory ? !entry.isDirectory() : !entry.isFile() || entry.nlink !== 1n)) {
      throw new Error('WORKSPACE_GIT_UNAVAILABLE');
    }
    // Windows may retain an 8.3 spelling in one path and expand it in another.
    // Compare the underlying object after rejecting redirects with lstat.
    const canonical = await realpath(path).catch(() => '');
    const resolved = canonical ? await stat(canonical, { bigint: true }).catch(() => undefined) : undefined;
    if (!resolved || resolved.dev !== entry.dev || resolved.ino !== entry.ino) throw new Error('WORKSPACE_GIT_UNAVAILABLE');
    return true;
  };
  await inspect(dir, true);
  for (const name of ['HEAD', 'config']) await inspect(join(dir, name), false);
  for (const name of ['packed-refs', 'index']) await inspect(join(dir, name), false, true);
  for (const name of ['commondir', 'config.worktree', 'shallow', 'objects/info/alternates', 'objects/info/http-alternates', 'info/grafts']) {
    if (await lstat(join(dir, ...name.split('/'))).then(() => true, () => false)) throw new Error('WORKSPACE_GIT_UNAVAILABLE');
  }
  // Git resolves refs and objects beneath these directories. Reject redirects
  // throughout the traversed metadata, including hard-linked metadata files.
  const queue = [join(dir, 'refs'), join(dir, 'objects')];
  let visited = 0;
  while (queue.length) {
    signal.throwIfAborted();
    const path = queue.shift()!;
    await inspect(path, true);
    const names = await readdir(path).catch(() => { throw new Error('WORKSPACE_GIT_UNAVAILABLE'); });
    if (visited + names.length > 20_000) throw new Error('WORKSPACE_GIT_UNAVAILABLE');
    visited += names.length;
    for (const name of names) {
      signal.throwIfAborted();
      const child = join(path, name);
      const info = await lstat(child).catch(() => { throw new Error('WORKSPACE_GIT_UNAVAILABLE'); });
      await inspect(child, info.isDirectory());
      if (info.isDirectory()) queue.push(child);
    }
  }
}

/** Compare an allowed current file with its committed Git blob without executing Git diff drivers. */
export async function readWorkspaceGitDiff(identity: WorkspaceDirectoryIdentity, capability: NativeWorkspaceRoot,
  addon: NativeWorkspaceAddon, suppliedPath: string, signal: AbortSignal) {
  const path = validateWorkspaceBrowserPath(identity, suppliedPath, false);
  let current: Awaited<ReturnType<typeof readWorkspaceFile>> | null;
  try { current = await readWorkspaceFile(identity, capability, addon, path, signal); }
  catch (error) {
    signal.throwIfAborted();
    const missing = await lstat(join(identity.path, ...path.split('/'))).then(() => false, problem =>
      (problem as NodeJS.ErrnoException).code === 'ENOENT');
    if (!missing) throw error;
    // A missing file cannot be opened by the browser. Only expose the committed
    // blob when Git independently confirms a non-conflicted deletion.
    const status = await inspectWorkspaceGit(identity, signal);
    if (!status.entries.some(entry => entry.path === path && !entry.conflict && (entry.index === 'D' || entry.working === 'D'))) throw error;
    current = null;
  }
  await assertDirectGitMetadata(identity, signal);
  const executable = await resolveWorkspaceGit(identity.path, signal);
  const git = async (args: string[]) => {
    signal.throwIfAborted();
    try {
      const result = await executeFile(executable, ['--no-pager', '--no-optional-locks', '--literal-pathspecs',
        '--git-dir=' + join(identity.path, '.git'), '--work-tree=' + identity.path, '-c', 'core.fsmonitor=false', ...args], {
        cwd: identity.path, signal, timeout: 5_000, maxBuffer: 70_000, windowsHide: true, encoding: 'buffer',
        env: { PATH: process.env.PATH ?? '', SystemRoot: process.env.SystemRoot ?? '', TEMP: process.env.TEMP ?? '',
          TMP: process.env.TMP ?? '', GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: process.platform === 'win32' ? 'NUL' : '/dev/null',
          GIT_TERMINAL_PROMPT: '0', GIT_NO_LAZY_FETCH: '1', GIT_NO_REPLACE_OBJECTS: '1' }
      });
      return result.stdout;
    } catch {
      signal.throwIfAborted();
      throw new Error('WORKSPACE_GIT_UNAVAILABLE');
    }
  };
  const config = (await git(['config', '--local', '--no-includes', '--null', '--list'])).toString('utf8');
  for (const item of config.split('\0')) {
    const key = item.split('\n', 1)[0]!.toLowerCase();
    if (/^(?:include\.|includeif\.|core\.worktree$|extensions\.)/u.test(key)) throw new Error('WORKSPACE_GIT_UNAVAILABLE');
  }
  const rootOutput = await git(['rev-parse', '--show-toplevel']);
  const gitRoot = await realpath(resolve(rootOutput.toString('utf8').trim())).catch(() => '');
  const rootStat = gitRoot ? await stat(gitRoot, { bigint: true }).catch(() => undefined) : undefined;
  const sameRoot = rootStat?.isDirectory() && rootStat.dev.toString() === identity.device && rootStat.ino.toString() === identity.inode;
  if (!sameRoot) throw new Error('WORKSPACE_GIT_UNAVAILABLE');
  const head = (await git(['rev-parse', '--verify', 'HEAD'])).toString('utf8').trim();
  if (!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u.test(head)) throw new Error('WORKSPACE_GIT_UNAVAILABLE');
  const tree = await git(['ls-tree', '-z', head, '--', path]);
  const verifyCurrent = async () => {
    await assertDirectGitMetadata(identity, signal);
    const liveHead = (await git(['rev-parse', '--verify', 'HEAD'])).toString('utf8').trim();
    if (current) {
      const live = await readWorkspaceFile(identity, capability, addon, path, signal);
      if (live.sha256 !== current.sha256) throw new Error('WORKSPACE_GIT_UNAVAILABLE');
    } else {
      const status = await inspectWorkspaceGit(identity, signal);
      if (!status.entries.some(entry => entry.path === path && !entry.conflict && (entry.index === 'D' || entry.working === 'D'))) throw new Error('WORKSPACE_GIT_UNAVAILABLE');
      // A staged deletion can coexist with a recreated working file.
      const missing = await lstat(join(identity.path, ...path.split('/'))).then(() => false, problem =>
        (problem as NodeJS.ErrnoException).code === 'ENOENT');
      if (!missing) throw new Error('WORKSPACE_GIT_UNAVAILABLE');
    }
    if (liveHead !== head) throw new Error('WORKSPACE_GIT_UNAVAILABLE');
    await assertWorkspaceDirectoryIdentity(identity);
  };
  let record: string;
  try { record = new TextDecoder('utf-8', { fatal: true }).decode(tree); }
  catch { throw new Error('WORKSPACE_GIT_UNAVAILABLE'); }
  const match = /^(100644|100755) blob ([a-f0-9]{40}|[a-f0-9]{64})\t([^\0]+)\0$/u.exec(record);
  if (tree.byteLength === 0) {
    if (!current) throw new Error('WORKSPACE_GIT_UNAVAILABLE');
    await verifyCurrent();
    return { path, original: '', modified: current.text, originalSha256: null, modifiedSha256: current.sha256, tracked: false };
  }
  if (!match || match[3] !== path) throw new Error('WORKSPACE_GIT_UNAVAILABLE');
  const bytes = await git(['cat-file', 'blob', match[2]!]);
  if (bytes.byteLength > 65_536 || bytes.includes(0)) throw new Error('WORKSPACE_FILE_UNREADABLE_OR_TOO_LARGE');
  const objectHash = createHash(match[2]!.length === 64 ? 'sha256' : 'sha1')
    .update(`blob ${bytes.byteLength}\0`).update(bytes).digest('hex');
  if (objectHash !== match[2]) throw new Error('WORKSPACE_GIT_UNAVAILABLE');
  let original: string;
  try { original = new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
  catch { throw new Error('WORKSPACE_FILE_NOT_UTF8'); }
  if (containsLikelySecretContent(original)) throw new Error('WORKSPACE_PRIVATE_CONTENT_BLOCKED');
  await verifyCurrent();
  return { path, original, modified: current?.text ?? '', originalSha256: createHash('sha256').update(bytes).digest('hex'),
    modifiedSha256: current?.sha256 ?? null, tracked: true };
}
