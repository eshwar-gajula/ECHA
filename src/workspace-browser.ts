import { createHash } from 'node:crypto';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import type { NativeWorkspaceAddon, NativeWorkspaceRoot, NativeWorkspaceCancellationToken } from './native-workspace.js';
import { assertWorkspaceDirectoryIdentity, type WorkspaceDirectoryIdentity } from './workspace-boundary.js';
import { containsLikelySecretContent, isIgnoredWorkspaceDirectory, isPrivateWorkspacePath, isSearchableWorkspaceFile } from './workspace-policy.js';

export const WORKSPACE_BROWSER_DIRECTORY_LIMIT = 256;
export const WORKSPACE_BROWSER_FILE_BYTES = 65_536;
export const WORKSPACE_BROWSER_SEARCH_FILE_LIMIT = 128;
export const WORKSPACE_BROWSER_SEARCH_BYTES = 8_388_608;
export const WORKSPACE_BROWSER_SEARCH_MATCH_LIMIT = 50;

export type WorkspaceBrowserDirectory = {
  path: string;
  entries: Array<{ name: string; path: string; kind: 'file' | 'directory'; size: number }>;
  truncated: boolean;
};

export type WorkspaceBrowserFile = { path: string; text: string; sha256: string; bytes: number };
export type WorkspaceBrowserSearch = {
  matches: Array<{ path: string; line: number; excerpt: string }>;
  filesScanned: number;
  bytesScanned: number;
  truncated: boolean;
};

async function withCancellation<T>(addon: NativeWorkspaceAddon, signal: AbortSignal,
  operation: (token: NativeWorkspaceCancellationToken) => Promise<T>): Promise<T> {
  signal.throwIfAborted();
  const token = new addon.CancellationToken();
  const cancel = () => token.cancel();
  signal.addEventListener('abort', cancel, { once: true });
  if (signal.aborted) cancel();
  try {
    const result = await operation(token);
    signal.throwIfAborted();
    return result;
  } catch (error) {
    signal.throwIfAborted();
    throw error;
  } finally {
    signal.removeEventListener('abort', cancel);
  }
}

function safeRelativePath(identity: WorkspaceDirectoryIdentity, supplied: string, allowRoot: boolean): string {
  if (typeof supplied !== 'string' || supplied.length > 1000 || supplied.includes('\0') || /[\x00-\x1f\x7f-\x9f]/u.test(supplied) ||
      supplied.includes('\\') || supplied.includes(':') || supplied.startsWith('/') ||
      (!allowRoot && supplied.length === 0)) throw new Error('INVALID_WORKSPACE_PATH');
  if (supplied === '') return '';
  const parts = supplied.split('/');
  if (parts.some(part => !part || part === '.' || part === '..')) throw new Error('INVALID_WORKSPACE_PATH');
  const target = resolve(identity.path, ...parts);
  const relativePath = relative(identity.path, target);
  if (!relativePath || relativePath === '..' || relativePath.startsWith('..' + sep) || isAbsolute(relativePath)) {
    throw new Error('INVALID_WORKSPACE_PATH');
  }
  const normalized = relativePath.split(sep).join('/');
  if (isPrivateWorkspacePath(normalized) || containsLikelySecretContent(normalized)) throw new Error('PRIVATE_WORKSPACE_PATH');
  return normalized;
}

function nativePath(value: string): string {
  return value ? value.split('/').join(sep) : '';
}

function safeEntryName(name: unknown): name is string {
  return typeof name === 'string' && name.length > 0 && name.length <= 255 && name !== '.' && name !== '..' &&
    !/[\\/:\x00-\x1f\x7f-\x9f]/u.test(name);
}

export async function listWorkspaceDirectory(identity: WorkspaceDirectoryIdentity, capability: NativeWorkspaceRoot,
  addon: NativeWorkspaceAddon, suppliedPath: string, signal: AbortSignal): Promise<WorkspaceBrowserDirectory> {
  await assertWorkspaceDirectoryIdentity(identity);
  const path = safeRelativePath(identity, suppliedPath, true);
  const page = await withCancellation(addon, signal, token => capability.listDirectory(nativePath(path), WORKSPACE_BROWSER_DIRECTORY_LIMIT, token));
  const entries: WorkspaceBrowserDirectory['entries'] = [];
  let incomplete = page.truncated || page.entries.length >= WORKSPACE_BROWSER_DIRECTORY_LIMIT;
  for (const entry of page.entries) {
    if (!safeEntryName(entry.name)) { incomplete = true; continue; }
    const itemPath = path ? path + '/' + entry.name : entry.name;
    if (itemPath.length > 1000) { incomplete = true; continue; }
    if (isPrivateWorkspacePath(itemPath) || containsLikelySecretContent(itemPath)) continue;
    // A reparse point cannot be followed safely. Report incomplete coverage
    // so a verification snapshot cannot silently omit a linked source tree.
    if (entry.kind === 'reparse') {
      if (!isIgnoredWorkspaceDirectory(entry.name)) incomplete = true;
      continue;
    }
    if ((entry.kind !== 'file' && entry.kind !== 'directory') || !Number.isSafeInteger(entry.size) || entry.size < 0) {
      incomplete = true; continue;
    }
    if (entry.kind === 'directory' && isIgnoredWorkspaceDirectory(entry.name)) continue;
    entries.push({ name: entry.name, path: itemPath, kind: entry.kind, size: entry.kind === 'file' ? entry.size : 0 });
  }
  entries.sort((a, b) => {
    if (a.kind !== b.kind) return a.kind === 'directory' ? -1 : 1;
    return a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true });
  });
  await assertWorkspaceDirectoryIdentity(identity);
  return { path, entries, truncated: incomplete };
}

export async function readWorkspaceFile(identity: WorkspaceDirectoryIdentity, capability: NativeWorkspaceRoot,
  addon: NativeWorkspaceAddon, suppliedPath: string, signal: AbortSignal): Promise<WorkspaceBrowserFile> {
  await assertWorkspaceDirectoryIdentity(identity);
  const path = safeRelativePath(identity, suppliedPath, false);
  if (!isSearchableWorkspaceFile(path)) throw new Error('WORKSPACE_FILE_TYPE_UNSUPPORTED');
  const bytes = await withCancellation(addon, signal, token => capability.readFile(nativePath(path), WORKSPACE_BROWSER_FILE_BYTES, token));
  if (bytes.byteLength > WORKSPACE_BROWSER_FILE_BYTES) throw new Error('WORKSPACE_FILE_UNREADABLE_OR_TOO_LARGE');
  if (bytes.includes(0)) throw new Error('WORKSPACE_BINARY_FILE');
  let text: string;
  try { text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes); }
  catch { throw new Error('WORKSPACE_FILE_NOT_UTF8'); }
  if (containsLikelySecretContent(text)) throw new Error('WORKSPACE_PRIVATE_CONTENT_BLOCKED');
  await assertWorkspaceDirectoryIdentity(identity);
  return { path, text, sha256: createHash('sha256').update(bytes).digest('hex'), bytes: bytes.byteLength };
}

export async function searchWorkspaceFiles(identity: WorkspaceDirectoryIdentity, capability: NativeWorkspaceRoot,
  addon: NativeWorkspaceAddon, query: string, signal: AbortSignal): Promise<WorkspaceBrowserSearch> {
  if (typeof query !== 'string' || !query.trim() || query.length > 200 || /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/u.test(query)) {
    throw new Error('INVALID_WORKSPACE_SEARCH');
  }
  await assertWorkspaceDirectoryIdentity(identity);
  const result = await withCancellation(addon, signal, token => capability.searchText(query, WORKSPACE_BROWSER_SEARCH_FILE_LIMIT,
    WORKSPACE_BROWSER_SEARCH_BYTES, WORKSPACE_BROWSER_SEARCH_MATCH_LIMIT, token));
  const matches: WorkspaceBrowserSearch['matches'] = [];
  for (const match of result.matches) {
    if (!match || typeof match.path !== 'string' || !Number.isInteger(match.line) || match.line < 1 ||
        typeof match.excerpt !== 'string' || match.excerpt.length > 1000 || containsLikelySecretContent(match.excerpt)) continue;
    const target = resolve(identity.path, match.path);
    const relativePath = relative(identity.path, target);
    if (!relativePath || relativePath === '..' || relativePath.startsWith('..' + sep) || isAbsolute(relativePath)) continue;
    const path = relativePath.split(sep).join('/');
    if (path.length > 1000 || isPrivateWorkspacePath(path) || containsLikelySecretContent(path) || !isSearchableWorkspaceFile(path)) continue;
    matches.push({ path, line: match.line, excerpt: match.excerpt.slice(0, 500) });
    if (matches.length >= WORKSPACE_BROWSER_SEARCH_MATCH_LIMIT) break;
  }
  await assertWorkspaceDirectoryIdentity(identity);
  return {
    matches,
    filesScanned: Math.max(0, Math.min(WORKSPACE_BROWSER_SEARCH_FILE_LIMIT, Number.isSafeInteger(result.filesScanned) ? result.filesScanned : 0)),
    bytesScanned: Math.max(0, Math.min(WORKSPACE_BROWSER_SEARCH_BYTES, Number.isSafeInteger(result.bytesScanned) ? result.bytesScanned : 0)),
    truncated: result.truncated || matches.length >= WORKSPACE_BROWSER_SEARCH_MATCH_LIMIT
  };
}

export function validateWorkspaceBrowserPath(identity: WorkspaceDirectoryIdentity, supplied: string, allowRoot = true): string {
  return safeRelativePath(identity, supplied, allowRoot);
}
