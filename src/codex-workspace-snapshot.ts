import { createHash } from 'node:crypto';
import { constants as fsConstants } from 'node:fs';
import { open, lstat, mkdir, mkdtemp, readdir, realpath, readFile, rm, stat, writeFile } from 'node:fs/promises';
import type { BigIntStats } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { assertWorkspaceDirectoryIdentity, captureWorkspaceDirectoryIdentity, type WorkspaceDirectoryIdentity } from './workspace-boundary.js';
import { containsLikelySecretContent, isIgnoredWorkspaceDirectory, isPrivateWorkspacePath, isSearchableWorkspaceFile } from './workspace-policy.js';

const MAX_FILES = 200;
const MAX_FILE_BYTES = 64 * 1024;
const MAX_TOTAL_BYTES = 4 * 1024 * 1024;
const MAX_DEPTH = 20;
const MAX_ENTRIES = 2_000;
const SNAPSHOT_PREFIX = 'echa-codex-snapshot-';
const SNAPSHOT_MARKER_SUFFIX = '.echa-marker';
const SNAPSHOT_MARKER_OWNER = 'echa-codex-workspace-snapshot';
const DEFAULT_STALE_SNAPSHOT_AGE_MS = 60 * 60 * 1_000;
const NEVER_COPY_DIRECTORIES = new Set(['.agents', '.codex']);
const ALLOWED_HIDDEN_FILES = new Set(['.gitignore', '.dockerignore']);

export type CodexWorkspaceSnapshot = {
  identity: WorkspaceDirectoryIdentity;
  files: ReadonlyMap<string, { sha256: string }>;
  omittedFiles: number;
  dispose(): Promise<void>;
};

function pathKey(value: string): string {
  const normalized = resolve(value);
  return process.platform === 'win32' ? normalized.toLocaleLowerCase('en-US') : normalized;
}

function markerPathFor(snapshotPath: string): string {
  return join(dirname(snapshotPath), `${basename(snapshotPath)}${SNAPSHOT_MARKER_SUFFIX}`);
}

function markerContentsFor(snapshotPath: string): string {
  return JSON.stringify({ owner: SNAPSHOT_MARKER_OWNER, schemaVersion: 1, directory: basename(snapshotPath), pid: process.pid });
}

async function readOwnedSnapshotMarker(path: string, snapshotPath: string): Promise<string | undefined> {
  const info = await lstat(path, { bigint: true }).catch(() => undefined);
  if (!info || !info.isFile() || info.isSymbolicLink() || info.nlink !== 1n || info.size > 512n) return undefined;
  const contents = await readFile(path, 'utf8').catch(() => undefined);
  if (typeof contents !== 'string') return undefined;
  try {
    const value = JSON.parse(contents) as Record<string, unknown>;
    if (value.owner !== SNAPSHOT_MARKER_OWNER || value.schemaVersion !== 1 || value.directory !== basename(snapshotPath) ||
        !Number.isSafeInteger(value.pid) || typeof value.pid !== 'number' || value.pid < 1) return undefined;
    return contents;
  } catch { return undefined; }
}

function isProcessAlive(pid: number): boolean {
  try { process.kill(pid, 0); return true; }
  catch (error) {
    const code = error && typeof error === 'object' && 'code' in error ? error.code : undefined;
    return code !== 'ESRCH';
  }
}

export type StaleCodexSnapshotCleanupReport = { removed: number; skipped: number; failed: number };

/** Remove only ECHA-marked snapshot directories older than the maximum Codex run lifetime. */
export async function cleanupStaleCodexWorkspaceSnapshots(options: {
  now?: number;
  maxAgeMs?: number;
  processIsAlive?: (pid: number) => boolean;
} = {}): Promise<StaleCodexSnapshotCleanupReport> {
  const now = Number.isFinite(options.now) ? options.now! : Date.now();
  const maxAgeMs = Number.isSafeInteger(options.maxAgeMs) ? Math.max(DEFAULT_STALE_SNAPSHOT_AGE_MS, Math.min(7 * 24 * 60 * 60 * 1_000, options.maxAgeMs!)) : DEFAULT_STALE_SNAPSHOT_AGE_MS;
  const tempRoot = await realpath(tmpdir()).catch(() => undefined);
  if (!tempRoot) throw new Error('CODEX_SNAPSHOT_CLEANUP_UNAVAILABLE');
  const entries = await readdir(tempRoot, { withFileTypes: true }).catch(() => undefined);
  if (!entries) throw new Error('CODEX_SNAPSHOT_CLEANUP_UNAVAILABLE');
  const report: StaleCodexSnapshotCleanupReport = { removed: 0, skipped: 0, failed: 0 };
  for (const entry of entries) {
    if (!entry.name.startsWith(SNAPSHOT_PREFIX)) continue;
    const snapshotPath = join(tempRoot, entry.name);
    const markerPath = markerPathFor(snapshotPath);
    try {
      if (!entry.isDirectory() || entry.isSymbolicLink()) { report.skipped++; continue; }
      const info = await lstat(snapshotPath, { bigint: true });
      const canonical = await realpath(snapshotPath);
      const markerContents = await readOwnedSnapshotMarker(markerPath, snapshotPath);
      if (!info.isDirectory() || info.isSymbolicLink() || pathKey(dirname(canonical)) !== pathKey(tempRoot) || !markerContents) {
        report.skipped++;
        continue;
      }
      const marker = JSON.parse(markerContents) as { pid: number };
      if ((options.processIsAlive ?? isProcessAlive)(marker.pid) || now - Number(info.mtimeMs) < maxAgeMs) { report.skipped++; continue; }
      const identity = await captureWorkspaceDirectoryIdentity(snapshotPath);
      if (!identity || pathKey(identity.path) !== pathKey(canonical)) { report.skipped++; continue; }
      await assertWorkspaceDirectoryIdentity(identity);
      await rm(snapshotPath, { recursive: true, force: true });
      await rm(markerPath, { force: true });
      report.removed++;
    } catch { report.failed++; }
  }
  return report;
}

function sameFile(a: BigIntStats, b: BigIntStats): boolean {
  return a.isFile() && b.isFile() && !a.isSymbolicLink() && !b.isSymbolicLink() &&
    a.dev === b.dev && a.ino === b.ino && a.nlink === 1n && b.nlink === 1n &&
    a.size === b.size && a.mtimeNs === b.mtimeNs && a.ctimeNs === b.ctimeNs;
}

function safeRelativePath(value: string): string | undefined {
  if (!value || value.length > 1_024 || value.includes('\\') || /[\x00-\x1f\x7f]/u.test(value)) return undefined;
  const segments = value.split('/');
  if (segments.some(segment => !segment || segment === '.' || segment === '..')) return undefined;
  const normalized = segments.join('/');
  if (isAbsolute(normalized) || isPrivateWorkspacePath(normalized)) return undefined;
  return normalized;
}

function containedPath(root: string, relativePath: string): string | undefined {
  const target = resolve(root, ...relativePath.split('/'));
  const relation = relative(root, target);
  if (!relation || relation === '..' || relation.startsWith(`..${sep}`) || isAbsolute(relation)) return undefined;
  return target;
}

async function readSmallRegularFile(path: string, before: BigIntStats, signal?: AbortSignal): Promise<Buffer | undefined> {
  signal?.throwIfAborted();
  if (!before.isFile() || before.isSymbolicLink() || before.nlink !== 1n || before.size < 0n || before.size > BigInt(MAX_FILE_BYTES)) return undefined;
  let handle: Awaited<ReturnType<typeof open>> | undefined;
  try {
    const noFollow = typeof fsConstants.O_NOFOLLOW === 'number' ? fsConstants.O_NOFOLLOW : 0;
    handle = await open(path, fsConstants.O_RDONLY | noFollow);
    const opened = await handle.stat({ bigint: true });
    if (!sameFile(before, opened)) return undefined;

    const output = Buffer.alloc(MAX_FILE_BYTES + 1);
    let offset = 0;
    while (offset < output.length) {
      signal?.throwIfAborted();
      const result = await handle.read(output, offset, output.length - offset, offset);
      if (result.bytesRead === 0) break;
      offset += result.bytesRead;
    }
    if (offset > MAX_FILE_BYTES) return undefined;
    const bytes = output.subarray(0, offset);
    const after = await handle.stat({ bigint: true });
    if (!sameFile(opened, after)) return undefined;
    return bytes;
  } catch {
    signal?.throwIfAborted();
    return undefined;
  } finally {
    await handle?.close().catch(() => {});
  }
}

async function ensureSnapshotParent(snapshotRoot: string, relativePath: string): Promise<string | undefined> {
  const parts = relativePath.split('/');
  const name = parts.pop();
  if (!name) return undefined;
  let current = snapshotRoot;
  for (const part of parts) {
    current = join(current, part);
    try { await mkdir(current, { mode: 0o700 }); }
    catch (error) {
      const code = error && typeof error === 'object' && 'code' in error ? error.code : undefined;
      if (code !== 'EEXIST') return undefined;
    }
    const info = await lstat(current).catch(() => undefined);
    if (!info || info.isSymbolicLink() || !info.isDirectory()) return undefined;
  }
  return join(current, name);
}

/**
 * Build a bounded, disposable, text-only workspace copy for a cloud Codex task.
 * The caller must map returned paths to the source workspace and recheck hashes
 * before accepting any observation or proposal.
 */
export async function createCodexWorkspaceSnapshot(sourceIdentity: WorkspaceDirectoryIdentity, signal?: AbortSignal): Promise<CodexWorkspaceSnapshot> {
  signal?.throwIfAborted();
  await assertWorkspaceDirectoryIdentity(sourceIdentity);
  signal?.throwIfAborted();
  const sourceRoot = sourceIdentity.path;
  // Windows may expose TMP through an 8.3 alias. Create the snapshot under
  // the canonical parent so its captured identity and disposal path agree.
  const canonicalTemp = await realpath(tmpdir()).catch(() => undefined);
  if (!canonicalTemp) throw new Error('CODEX_SNAPSHOT_UNAVAILABLE');
  const tempRoot = await mkdtemp(join(canonicalTemp, SNAPSHOT_PREFIX));
  const tempMarker = markerPathFor(tempRoot);
  try { await writeFile(tempMarker, markerContentsFor(tempRoot), { flag: 'wx', mode: 0o600 }); }
  catch {
    await rm(tempRoot, { recursive: true, force: true }).catch(() => {});
    throw new Error('CODEX_SNAPSHOT_UNAVAILABLE');
  }
  const snapshotIdentity = await captureWorkspaceDirectoryIdentity(tempRoot);
  if (!snapshotIdentity || pathKey(snapshotIdentity.path) !== pathKey(tempRoot)) {
    await rm(tempRoot, { recursive: true, force: true }).catch(() => {});
    await rm(tempMarker, { force: true }).catch(() => {});
    throw new Error('CODEX_SNAPSHOT_UNAVAILABLE');
  }

  const manifest = new Map<string, { sha256: string }>();
  let omittedFiles = 0;
  let totalBytes = 0;
  let seenEntries = 0;
  let stopped = false;

  const copyFile = async (relativePath: string): Promise<void> => {
    signal?.throwIfAborted();
    const safePath = safeRelativePath(relativePath);
    const sourcePath = safePath ? containedPath(sourceRoot, safePath) : undefined;
    if (!safePath || !sourcePath || !isSearchableWorkspaceFile(safePath)) { omittedFiles++; return; }

    const before = await lstat(sourcePath, { bigint: true }).catch(() => undefined);
    if (!before || !before.isFile() || before.isSymbolicLink() || before.nlink !== 1n || before.size < 0n || before.size > BigInt(MAX_FILE_BYTES)) {
      omittedFiles++;
      return;
    }
    const canonicalBefore = await realpath(sourcePath).catch(() => undefined);
    if (!canonicalBefore || pathKey(canonicalBefore) !== pathKey(sourcePath)) { omittedFiles++; return; }
    const bytes = await readSmallRegularFile(sourcePath, before, signal);
    signal?.throwIfAborted();
    if (!bytes) { omittedFiles++; return; }

    let text: string;
    try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
    catch { omittedFiles++; return; }
    if (text.includes('\0') || containsLikelySecretContent(text) || bytes.length + totalBytes > MAX_TOTAL_BYTES || manifest.size >= MAX_FILES) {
      omittedFiles++;
      return;
    }

    const afterPath = await lstat(sourcePath, { bigint: true }).catch(() => undefined);
    const canonicalAfter = await realpath(sourcePath).catch(() => undefined);
    if (!afterPath || !sameFile(before, afterPath) || !canonicalAfter || pathKey(canonicalAfter) !== pathKey(sourcePath)) {
      omittedFiles++;
      return;
    }
    await assertWorkspaceDirectoryIdentity(sourceIdentity);

    signal?.throwIfAborted();
    const target = await ensureSnapshotParent(tempRoot, safePath);
    if (!target) { omittedFiles++; return; }
    let output: Awaited<ReturnType<typeof open>> | undefined;
    try {
      output = await open(target, 'wx', 0o600);
      await output.writeFile(bytes);
    } catch {
      omittedFiles++;
      await rm(target, { force: true }).catch(() => {});
      return;
    } finally {
      await output?.close().catch(() => {});
    }
    const copied = await stat(target, { bigint: true }).catch(() => undefined);
    if (!copied?.isFile() || copied.nlink !== 1n || copied.size !== BigInt(bytes.length)) {
      omittedFiles++;
      await rm(target, { force: true }).catch(() => {});
      return;
    }
    const posixPath = safePath.split(sep).join('/');
    manifest.set(posixPath, { sha256: createHash('sha256').update(bytes).digest('hex') });
    totalBytes += bytes.length;
  };

  const visit = async (directory: string, relativeDirectory: string, depth: number): Promise<void> => {
    signal?.throwIfAborted();
    if (stopped) return;
    if (depth > MAX_DEPTH) { stopped = true; return; }
    const entries = await readdir(directory, { withFileTypes: true }).catch(() => undefined);
    if (!entries) { omittedFiles++; return; }
    entries.sort((a, b) => a.name.localeCompare(b.name, 'en-US'));
    for (const entry of entries) {
      signal?.throwIfAborted();
      if (stopped) break;
      seenEntries++;
      if (seenEntries > MAX_ENTRIES) { stopped = true; break; }
      const relativePath = relativeDirectory ? `${relativeDirectory}/${entry.name}` : entry.name;
      if (!safeRelativePath(relativePath)) { omittedFiles++; continue; }

      const entryPath = containedPath(sourceRoot, relativePath);
      if (!entryPath) { omittedFiles++; continue; }
      const info = await lstat(entryPath, { bigint: true }).catch(() => undefined);
      if (!info || info.isSymbolicLink()) { omittedFiles++; continue; }

      if (info.isDirectory()) {
        const lowerName = entry.name.toLocaleLowerCase('en-US');
        if (entry.name.startsWith('.') || NEVER_COPY_DIRECTORIES.has(lowerName) || isIgnoredWorkspaceDirectory(entry.name) || isPrivateWorkspacePath(relativePath)) {
          continue;
        }
        if (depth >= MAX_DEPTH) { stopped = true; continue; }
        const canonical = await realpath(entryPath).catch(() => undefined);
        if (!canonical || pathKey(canonical) !== pathKey(entryPath)) { omittedFiles++; continue; }
        await visit(entryPath, relativePath, depth + 1);
      } else if (info.isFile()) {
        if (entry.name.startsWith('.') && !ALLOWED_HIDDEN_FILES.has(entry.name.toLocaleLowerCase('en-US'))) {
          omittedFiles++;
          continue;
        }
        await copyFile(relativePath);
      }
    }
  };

  try {
    await visit(sourceRoot, '', 0);
    await assertWorkspaceDirectoryIdentity(sourceIdentity);
    await assertWorkspaceDirectoryIdentity(snapshotIdentity);
    signal?.throwIfAborted();
  } catch (error) {
    let cleanupFailed = false;
    await rm(tempRoot, { recursive: true, force: true }).catch(() => { cleanupFailed = true; });
    await rm(tempMarker, { force: true }).catch(() => { cleanupFailed = true; });
    if (cleanupFailed) throw new Error('CODEX_SNAPSHOT_CLEANUP_FAILED');
    signal?.throwIfAborted();
    if (error instanceof Error && error.message === 'WORKSPACE_ROOT_CHANGED') throw error;
    throw new Error('CODEX_SNAPSHOT_UNAVAILABLE');
  }

  let disposed = false;
  return {
    identity: snapshotIdentity,
    files: manifest,
    omittedFiles,
    async dispose() {
      if (disposed) return;
      // Only remove the exact temporary directory we created, while its identity is intact.
      const canonicalTempRoot = await realpath(tmpdir()).catch(() => undefined);
      const canonicalSnapshot = await realpath(snapshotIdentity.path).catch(() => undefined);
      const markerContents = await readOwnedSnapshotMarker(tempMarker, snapshotIdentity.path);
      if (!canonicalTempRoot || !canonicalSnapshot ||
          pathKey(dirname(canonicalSnapshot)) !== pathKey(canonicalTempRoot) ||
          !basename(canonicalSnapshot).startsWith(SNAPSHOT_PREFIX) || !markerContents || markerContents !== markerContentsFor(snapshotIdentity.path)) {
        throw new Error('CODEX_SNAPSHOT_CLEANUP_UNVERIFIED');
      }
      await assertWorkspaceDirectoryIdentity(snapshotIdentity);
      await rm(snapshotIdentity.path, { recursive: true, force: true });
      disposed = true;
      await rm(tempMarker, { force: true });
    }
  };
}
