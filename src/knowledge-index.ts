import { createHash } from 'node:crypto';
import { open, opendir, realpath, stat } from 'node:fs/promises';
import type { FileHandle } from 'node:fs/promises';
import type { Stats } from 'node:fs';
import { extname, isAbsolute, relative, resolve, sep } from 'node:path';
import type { KnowledgeDocumentInput, KnowledgeSearchResult, KnowledgeSyncResult, Store } from './storage.js';
import { containsLikelySecretContent, isIgnoredWorkspaceDirectory, isPrivateWorkspacePath } from './workspace-policy.js';

export type KnowledgeScanLimits = {
  maxFiles: number;
  maxDirectories: number;
  maxEntries: number;
  maxDepth: number;
  maxFileBytes: number;
  maxTotalBytes: number;
};
export type ScanWorkspaceOptions = { signal?: AbortSignal; limits?: Partial<KnowledgeScanLimits>; allowedRoot?: string };

const activeKnowledgeSyncs = new WeakMap<Store, Set<string>>();

const defaultLimits: KnowledgeScanLimits = {
  maxFiles: 1000, maxDirectories: 2000, maxEntries: 10_000, maxDepth: 32, maxFileBytes: 256_000, maxTotalBytes: 20_000_000
};
const indexedExtensions = new Set([
  '.md', '.mdx', '.txt', '.rst', '.adoc', '.json', '.jsonc', '.yaml', '.yml', '.toml', '.ini', '.cfg', '.conf', '.xml', '.csv',
  '.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.mts', '.cts', '.py', '.rs', '.go', '.java', '.cs', '.c', '.h', '.cpp', '.hpp',
  '.sh', '.ps1', '.bat', '.cmd', '.css', '.scss', '.html', '.sql', '.properties', '.gradle', '.graphql', '.proto'
]);
const indexedBasenames = new Set(['readme', 'makefile', 'dockerfile', '.gitignore', '.dockerignore']);
const ignoredDirectories = new Set([
  '.git', '.hg', '.svn', '.data', 'node_modules', 'dist', 'build', 'coverage', '.next', '.turbo', 'target', '.venv', 'venv',
  'vendor', 'bin', 'obj', '.cache', 'tmp', 'temp'
]);
const privateBasename = /^(?:\.env(?:\..*)?|\.npmrc|\.pypirc)$/i;
const privateWords = /(?:^|[._-])(?:credential|credentials|secret|secrets|password|token|private|id_rsa|id_ed25519)(?:[._-]|$)/i;
const privateDirectory = /(?:^|[._-])(?:\.?data|ssh|aws|azure|kube|gnupg|secrets?|credentials?|private|tokens?|keys?)(?:[._-]|$)/i;

function isWithin(root: string, path: string): boolean {
  const candidate = relative(root, path);
  return candidate === '' || (candidate !== '..' && !candidate.startsWith(`..${sep}`) && !isAbsolute(candidate));
}

function isIndexableName(name: string): boolean {
  const lower = name.toLocaleLowerCase();
  if (privateBasename.test(name) || privateWords.test(name) || isPrivateWorkspacePath(name)) return false;
  return indexedBasenames.has(lower) || indexedExtensions.has(extname(lower));
}

function isPrivateDirectory(name: string): boolean {
  return ignoredDirectories.has(name.toLocaleLowerCase()) || privateDirectory.test(name) || privateWords.test(name) || isIgnoredWorkspaceDirectory(name);
}

const containsLikelySecret = containsLikelySecretContent;

function scanLimitError(): Error { return new Error('KNOWLEDGE_SCAN_LIMIT'); }
function changedFileError(): Error { return new Error('KNOWLEDGE_FILE_CHANGED_DURING_SCAN'); }

function sameFile(a: Stats, b: Stats): boolean {
  return a.dev === b.dev && a.ino === b.ino && a.nlink === b.nlink && a.size === b.size && a.mtimeMs === b.mtimeMs && a.ctimeMs === b.ctimeMs;
}

async function readBounded(handle: FileHandle, maxBytes: number): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let offset = 0;
  const chunkSize = Math.min(64 * 1024, maxBytes + 1);
  while (offset <= maxBytes) {
    const buffer = Buffer.allocUnsafe(Math.min(chunkSize, maxBytes + 1 - offset));
    const { bytesRead } = await handle.read(buffer, 0, buffer.byteLength, offset);
    if (bytesRead === 0) break;
    offset += bytesRead;
    if (offset > maxBytes) throw changedFileError();
    chunks.push(buffer.subarray(0, bytesRead));
  }
  return Buffer.concat(chunks, offset);
}

type OpenedFile = { handle: FileHandle; path: string; metadata: Stats };

async function openContainedFile(root: string, candidate: string): Promise<OpenedFile | null> {
  const canonical = await realpath(candidate);
  // Scans exclude symbolic links. Preserve that policy when checking an
  // indexed path too, including links to another file inside the root. A
  // replacement link must not inherit the original source's attribution.
  if (!isWithin(root, canonical) || relative(candidate, canonical) !== '') return null;
  const before = await stat(canonical);
  if (!before.isFile() || before.nlink > 1) return null;
  const handle = await open(canonical, 'r');
  try {
    const opened: Stats = await handle.stat({ bigint: false });
    const currentPath = await realpath(candidate);
    const currentPathStat = await stat(currentPath);
    if (relative(candidate, currentPath) !== '' || !isWithin(root, currentPath) || !sameFile(before, opened) || !sameFile(opened, currentPathStat)) {
      throw changedFileError();
    }
    return { handle, path: candidate, metadata: opened };
  } catch (error) {
    await handle.close();
    throw error;
  }
}

async function canonicalBoundary(path: string | undefined): Promise<string | undefined> {
  if (!path) return undefined;
  try { return await realpath(resolve(path)); }
  catch { throw new Error('KNOWLEDGE_ROOT_UNAVAILABLE'); }
}

export async function scanWorkspaceDocuments(workspaceRoot: string, options: ScanWorkspaceOptions = {}): Promise<KnowledgeDocumentInput[]> {
  const limits = { ...defaultLimits, ...options.limits };
  if (!Number.isSafeInteger(limits.maxFiles) || limits.maxFiles < 1 || !Number.isSafeInteger(limits.maxDirectories) || limits.maxDirectories < 1 ||
      !Number.isSafeInteger(limits.maxEntries) || limits.maxEntries < 1 || !Number.isSafeInteger(limits.maxDepth) || limits.maxDepth < 0 ||
      !Number.isSafeInteger(limits.maxFileBytes) || limits.maxFileBytes < 1 || !Number.isSafeInteger(limits.maxTotalBytes) || limits.maxTotalBytes < 1)
    throw new Error('INVALID_KNOWLEDGE_LIMITS');
  const signal = options.signal;
  signal?.throwIfAborted();
  const allowedRoot = await canonicalBoundary(options.allowedRoot);
  let root: string;
  try { root = await realpath(resolve(workspaceRoot)); }
  catch { throw new Error('KNOWLEDGE_ROOT_UNAVAILABLE'); }
  if (allowedRoot && !isWithin(allowedRoot, root)) throw new Error('KNOWLEDGE_ROOT_OUTSIDE_ALLOWED');
  if (!(await stat(root)).isDirectory()) throw new Error('KNOWLEDGE_ROOT_UNAVAILABLE');

  const documents: KnowledgeDocumentInput[] = [];
  let filesSeen = 0;
  let entriesSeen = 0;
  let directoriesSeen = 0;
  let totalBytes = 0;
  const decoder = new TextDecoder('utf-8', { fatal: true });
  const visit = async (directory: string, depth: number): Promise<void> => {
    signal?.throwIfAborted();
    if (depth > limits.maxDepth) throw scanLimitError();
    if (++directoriesSeen > limits.maxDirectories) throw scanLimitError();
    const canonicalDirectory = await realpath(directory);
    if (!isWithin(root, canonicalDirectory)) return;
    const directoryHandle = await opendir(canonicalDirectory, { bufferSize: 64 });
    try {
      for await (const entry of directoryHandle) {
        signal?.throwIfAborted();
        if (++entriesSeen > limits.maxEntries) throw scanLimitError();
        if (entry.isSymbolicLink()) continue;
        const target = resolve(canonicalDirectory, entry.name);
        if (entry.isDirectory()) {
          if (!isPrivateDirectory(entry.name)) await visit(target, depth + 1);
          continue;
        }
        if (!entry.isFile()) continue;
        if (++filesSeen > limits.maxFiles) throw scanLimitError();
        if (!isIndexableName(entry.name)) continue;

        let opened: OpenedFile | null;
        try { opened = await openContainedFile(root, target); }
        catch (error) {
          if (error instanceof Error && 'code' in error && error.code === 'ENOENT') continue;
          throw new Error('KNOWLEDGE_SCAN_INCOMPLETE');
        }
        if (!opened) continue;
        try {
          if (opened.metadata.size > limits.maxFileBytes) continue;
          if (totalBytes + opened.metadata.size > limits.maxTotalBytes) throw scanLimitError();
          const bytes = await readBounded(opened.handle, limits.maxFileBytes);
          const after: Stats = await opened.handle.stat({ bigint: false });
          const currentPath = await realpath(opened.path);
          const currentPathStat = await stat(currentPath);
          if (!isWithin(root, currentPath) || !sameFile(opened.metadata, after) || !sameFile(after, currentPathStat) || bytes.byteLength !== opened.metadata.size)
            throw changedFileError();
          totalBytes += bytes.byteLength;
          if (bytes.byteLength === 0 || bytes.includes(0)) continue;
          let content: string;
          try { content = decoder.decode(bytes); } catch { continue; }
          if (containsLikelySecret(content)) continue;
          const path = relative(root, currentPath).split(sep).join('/');
          documents.push({ path, content, sha256: createHash('sha256').update(bytes).digest('hex'), bytes: bytes.byteLength,
            modifiedAt: new Date(after.mtimeMs).toISOString() });
        } catch (error) {
          if (error instanceof Error && ['KNOWLEDGE_SCAN_LIMIT', 'KNOWLEDGE_FILE_CHANGED_DURING_SCAN'].includes(error.message)) throw error;
          throw new Error('KNOWLEDGE_SCAN_INCOMPLETE');
        } finally { await opened.handle.close(); }
      }
    } finally { await directoryHandle.close().catch(() => {}); }
  };
  try { await visit(root, 0); }
  catch (error) {
    if (error instanceof Error && (error.name === 'AbortError' || error.message.startsWith('KNOWLEDGE_'))) throw error;
    throw new Error('KNOWLEDGE_SCAN_INCOMPLETE');
  }
  if (allowedRoot) {
    const currentAllowedRoot = await canonicalBoundary(options.allowedRoot);
    if (currentAllowedRoot !== allowedRoot) throw new Error('KNOWLEDGE_ROOT_CHANGED');
  }
  const currentRoot = await realpath(root).catch(() => '');
  if (currentRoot !== root) throw new Error('KNOWLEDGE_ROOT_CHANGED');
  documents.sort((a, b) => a.path.localeCompare(b.path));
  return documents;
}

export async function synchronizeProjectKnowledge(store: Store, projectId: string, workspaceRoot: string, options: ScanWorkspaceOptions = {}): Promise<KnowledgeSyncResult> {
  if (!store.getProject(projectId)) throw new Error('PROJECT_NOT_FOUND');
  let activeProjects = activeKnowledgeSyncs.get(store);
  if (activeProjects?.has(projectId)) throw new Error('KNOWLEDGE_SYNC_IN_PROGRESS');
  if (!activeProjects) { activeProjects = new Set<string>(); activeKnowledgeSyncs.set(store, activeProjects); }
  activeProjects.add(projectId);
  try {
    const expectedGeneration = store.getKnowledgeSyncGeneration(projectId);
    if (expectedGeneration === undefined) throw new Error('PROJECT_NOT_FOUND');
    const rootPath = await realpath(resolve(workspaceRoot)).catch(() => { throw new Error('KNOWLEDGE_ROOT_UNAVAILABLE'); });
    const allowedRoot = await canonicalBoundary(options.allowedRoot);
    if (allowedRoot && !isWithin(allowedRoot, rootPath)) throw new Error('KNOWLEDGE_ROOT_OUTSIDE_ALLOWED');
    const documents = await scanWorkspaceDocuments(rootPath, { ...options, allowedRoot });
    options.signal?.throwIfAborted();
    if (await realpath(rootPath).catch(() => '') !== rootPath) throw new Error('KNOWLEDGE_ROOT_CHANGED');
    return store.syncKnowledgeDocuments(projectId, rootPath, documents, expectedGeneration);
  } finally {
    activeProjects.delete(projectId);
    if (activeProjects.size === 0) activeKnowledgeSyncs.delete(store);
  }
}

export async function verifyKnowledgeSearchResults(rootPath: string, results: KnowledgeSearchResult[], signal?: AbortSignal,
  allowedRootPath?: string): Promise<{ results: KnowledgeSearchResult[]; staleCount: number }> {
  let root: string;
  let allowedRoot: string | undefined;
  try {
    root = await realpath(resolve(rootPath));
    allowedRoot = await canonicalBoundary(allowedRootPath);
    if (allowedRoot && !isWithin(allowedRoot, root)) return { results: [], staleCount: results.length };
  } catch { return { results: [], staleCount: results.length }; }
  const verified: KnowledgeSearchResult[] = [];
  let staleCount = 0;
  for (const result of results) {
    signal?.throwIfAborted();
    // Older indexes may predate current privacy rules. Never return their
    // stored excerpts without checking both the path and the complete source.
    if (isPrivateWorkspacePath(result.path) || containsLikelySecret(result.excerpt)) { staleCount++; continue; }
    const requested = resolve(root, ...result.path.split('/'));
    if (!isWithin(root, requested)) { staleCount++; continue; }
    let opened: OpenedFile | null = null;
    try {
      opened = await openContainedFile(root, requested);
      if (!opened || opened.metadata.size > defaultLimits.maxFileBytes) { staleCount++; continue; }
      const bytes = await readBounded(opened.handle, defaultLimits.maxFileBytes);
      const after: Stats = await opened.handle.stat({ bigint: false });
      const currentPath = await realpath(opened.path);
      const currentPathStat = await stat(currentPath);
      if (relative(opened.path, currentPath) !== '' || !isWithin(root, currentPath) || (allowedRoot && !isWithin(allowedRoot, currentPath)) || !sameFile(opened.metadata, after) ||
          !sameFile(after, currentPathStat) || bytes.byteLength !== opened.metadata.size ||
          createHash('sha256').update(bytes).digest('hex') !== result.sha256) staleCount++;
      else {
        const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
        if (text.includes('\0') || containsLikelySecret(text)) staleCount++;
        else {
          const lines = text.split(/\r\n|[\r\n]/u);
          if (!Number.isSafeInteger(result.startLine) || !Number.isSafeInteger(result.endLine) || result.startLine < 1 ||
              result.endLine < result.startLine || result.endLine > lines.length || result.endLine - result.startLine >= 200) {
            staleCount++;
            continue;
          }
          // Search snippets are untrusted index data. Reconstruct the displayed
          // excerpt from the same verified bytes as the citation's line range.
          const excerpt = lines.slice(result.startLine - 1, result.endLine).join('\n').slice(0, 500).replace(/[\ud800-\udbff]$/u, '');
          verified.push({ ...result, excerpt, bytes: bytes.byteLength });
        }
      }
    } catch {
      if (signal?.aborted) signal.throwIfAborted();
      staleCount++;
    } finally { await opened?.handle.close().catch(() => {}); }
  }
  return { results: verified, staleCount };
}

export type VerifiedKnowledgeSource = {
  path: string;
  sha256: string;
  bytes: number;
  modifiedAt: string;
  lineCount: number;
  startLine: number;
  endLine: number;
  content: string;
};

/** Read only the indexed version of a project source, rechecking containment and its current hash. */
export async function readVerifiedKnowledgeSource(rootPath: string, relativePath: string, expectedSha256: string,
  location: { startLine?: number; endLine?: number } = {}, signal?: AbortSignal, allowedRootPath?: string): Promise<VerifiedKnowledgeSource | null> {
  signal?.throwIfAborted();
  const segments = relativePath.split('/');
  if (!relativePath || relativePath.length > 1000 || relativePath.includes('\\') || relativePath.includes('\0') ||
      relativePath.startsWith('/') || segments.some(segment => !segment || segment === '.' || segment === '..') ||
      isPrivateWorkspacePath(relativePath) || !/^[a-f0-9]{64}$/.test(expectedSha256)) return null;

  const requestedStart = location.startLine;
  const requestedEnd = location.endLine;
  if ((requestedStart !== undefined && (!Number.isSafeInteger(requestedStart) || requestedStart < 1)) ||
      (requestedEnd !== undefined && (!Number.isSafeInteger(requestedEnd) || requestedEnd < 1)) ||
      (requestedStart !== undefined && requestedEnd !== undefined && requestedEnd < requestedStart) ||
      (requestedStart !== undefined && requestedEnd !== undefined && requestedEnd - requestedStart + 1 > 200)) {
    throw new Error('INVALID_KNOWLEDGE_LOCATION');
  }

  let root: string;
  let allowedRoot: string | undefined;
  try {
    root = await realpath(resolve(rootPath));
    allowedRoot = await canonicalBoundary(allowedRootPath);
  } catch { return null; }
  if (allowedRoot && !isWithin(allowedRoot, root)) return null;

  const requested = resolve(root, ...segments);
  if (!isWithin(root, requested)) return null;
  let opened: OpenedFile | null = null;
  try {
    signal?.throwIfAborted();
    opened = await openContainedFile(root, requested);
    if (!opened || opened.metadata.size < 1 || opened.metadata.size > defaultLimits.maxFileBytes) return null;
    const bytes = await readBounded(opened.handle, defaultLimits.maxFileBytes);
    signal?.throwIfAborted();
    const after: Stats = await opened.handle.stat({ bigint: false });
    const currentPath = await realpath(opened.path);
    const currentPathStat = await stat(currentPath);
    if (relative(opened.path, currentPath) !== '' || !isWithin(root, currentPath) || (allowedRoot && !isWithin(allowedRoot, currentPath)) ||
        !sameFile(opened.metadata, after) || !sameFile(after, currentPathStat) || bytes.byteLength !== opened.metadata.size ||
        createHash('sha256').update(bytes).digest('hex') !== expectedSha256) return null;

    let text: string;
    try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
    catch { return null; }
    if (text.includes('\0') || containsLikelySecret(text)) return null;
    // Search and semantic chunk locations count CR, LF and CRLF as one
    // newline. Use the same convention when opening their source ranges.
    const lines = text.split(/\r\n|[\r\n]/u);
    const lineCount = lines.length;
    const startLine = requestedStart ?? 1;
    const endLine = requestedEnd ?? Math.min(lineCount, startLine + 199);
    if (startLine > lineCount || endLine > lineCount || endLine < startLine || endLine - startLine + 1 > 200) {
      throw new Error('INVALID_KNOWLEDGE_LOCATION');
    }
    return {
      path: relative(root, currentPath).split(sep).join('/'), sha256: expectedSha256, bytes: bytes.byteLength,
      modifiedAt: new Date(after.mtimeMs).toISOString(), lineCount, startLine, endLine,
      content: lines.slice(startLine - 1, endLine).join('\n')
    };
  } catch (error) {
    if (signal?.aborted) signal.throwIfAborted();
    if (error instanceof Error && error.message === 'INVALID_KNOWLEDGE_LOCATION') throw error;
    return null;
  } finally { await opened?.handle.close().catch(() => {}); }
}
