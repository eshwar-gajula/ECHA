import { createRequire } from 'node:module';
import { dirname, resolve, win32 } from 'node:path';
import { fileURLToPath } from 'node:url';

export const NATIVE_WORKSPACE_FS_UNAVAILABLE = 'NATIVE_WORKSPACE_FS_UNAVAILABLE' as const;

export type NativeWorkspaceEntryKind = 'file' | 'directory' | 'reparse';

export interface NativeWorkspaceDirectoryEntry {
  name: string;
  kind: NativeWorkspaceEntryKind;
  size: number;
}

export interface NativeWorkspaceDirectoryPage {
  entries: NativeWorkspaceDirectoryEntry[];
  truncated: boolean;
}

export interface NativeWorkspaceSearchMatch {
  path: string;
  line: number;
  excerpt: string;
}

export interface NativeWorkspaceSearchPage {
  matches: NativeWorkspaceSearchMatch[];
  filesScanned: number;
  bytesScanned: number;
  truncated: boolean;
}

export interface NativeWorkspaceReplaceResult {
  originalSha256: string;
  updatedSha256: string;
  rollbackId?: string;
}
export interface NativeCreatedFile { sha256: string; identity: string }

export interface NativeWorkspaceCancellationToken {
  cancel(): void;
}

export interface NativeWorkspaceRoot {
  readFile(
    relativePath: string,
    maxBytes?: number,
    cancellation?: NativeWorkspaceCancellationToken,
  ): Promise<Buffer>;
  listDirectory(
    relativePath?: string,
    maxEntries?: number,
    cancellation?: NativeWorkspaceCancellationToken,
  ): Promise<NativeWorkspaceDirectoryPage>;
  searchText(
    query: string,
    maxFiles?: number,
    maxBytes?: number,
    maxMatches?: number,
    cancellation?: NativeWorkspaceCancellationToken,
  ): Promise<NativeWorkspaceSearchPage>;
  replaceFile(
    relativePath: string,
    expectedSha256: string,
    replacement: Buffer,
    cancellation?: NativeWorkspaceCancellationToken,
  ): Promise<NativeWorkspaceReplaceResult>;
  /** Create a new file in an existing directory. Publication never replaces an entry. */
  createFile?(relativePath: string, content: Buffer, cancellation?: NativeWorkspaceCancellationToken): Promise<NativeCreatedFile>;
  /** Remove only a regular file whose current bytes match the reviewed creation. */
  removeCreatedFile?(relativePath: string, expectedSha256: string, identity: string, cancellation?: NativeWorkspaceCancellationToken): Promise<void>;
  /** Creates .echa/skills/<name>/SKILL.md with safe directory provisioning. Never overwrites. */
  createSkillFile?(
    name: string,
    content: Buffer,
    cancellation?: NativeWorkspaceCancellationToken,
  ): Promise<string>;
  rollbackFile(
    rollbackId: string,
    expectedCurrentSha256: string,
    cancellation?: NativeWorkspaceCancellationToken,
  ): Promise<NativeWorkspaceReplaceResult>;
  /** Releases the retained root handle after all task operations have settled. */
  close?(): void;
}

export interface NativeWorkspaceAddon {
  CancellationToken: new () => NativeWorkspaceCancellationToken;
  openWorkspaceRoot(absoluteRoot: string, expectedDevice: string, expectedInode: string): NativeWorkspaceRoot;
}

export interface NativeWorkspaceLoadOptions {
  /** Test seam; production callers should use the current process platform. */
  platform?: NodeJS.Platform;
  /** Test seam; production callers use process.env. */
  env?: NodeJS.ProcessEnv;
  /** Injectable native loader for focused tests or host-specific packaging. */
  loadAddon?: (absolutePath: string) => unknown;
}

export class NativeWorkspaceUnavailableError extends Error {
  readonly code = NATIVE_WORKSPACE_FS_UNAVAILABLE;

  constructor() {
    super(NATIVE_WORKSPACE_FS_UNAVAILABLE);
    this.name = 'NativeWorkspaceUnavailableError';
  }
}

const addonFileName = 'echa_workspace_fs.node';
const safeNativeErrorMessages = new Set([
  'INVALID_WORKSPACE_PATH',
  'UNSUPPORTED_WORKSPACE_ROOT',
  'WORKSPACE_REPARSE_POINT_REJECTED',
  'WORKSPACE_NOT_DIRECTORY',
  'WORKSPACE_NOT_FILE',
  'WORKSPACE_PATH_NOT_FOUND',
  'WORKSPACE_REMOTE_ROOT_REJECTED',
  'WORKSPACE_HARD_LINK_REJECTED',
  'WORKSPACE_LIMIT_EXCEEDED',
  'WORKSPACE_OPERATION_CANCELLED',
  'WORKSPACE_FILESYSTEM_UNAVAILABLE',
  'WORKSPACE_CAPABILITY_CLOSED',
  'WORKSPACE_PATCH_PRECONDITION_FAILED',
  'WORKSPACE_PRIVATE_PATH_REJECTED',
  'WORKSPACE_PRIVATE_CONTENT_REJECTED',
  'WORKSPACE_NOT_UTF8',
  'WORKSPACE_ROLLBACK_NOT_FOUND',
  'WORKSPACE_WRITE_UNAVAILABLE',
  'WORKSPACE_ROOT_CHANGED',
  'INVALID_SHA256',
]);
const repositoryModuleDirectory = dirname(fileURLToPath(import.meta.url));
const requireFromModule = createRequire(import.meta.url);

function trustedRepositoryBuildPaths(): string[] {
  // Both src/native-workspace.ts and dist/native-workspace.js are one level under the repo root.
  return [resolve(repositoryModuleDirectory, '..', 'native', 'workspace-fs', 'target', 'release', addonFileName)];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function isFunction(value: unknown): value is (...args: never[]) => unknown {
  return typeof value === 'function';
}

function isCancellationTokenConstructor(value: unknown): value is NativeWorkspaceAddon['CancellationToken'] {
  if (typeof value !== 'function') return false;
  const prototype = (value as { prototype?: unknown }).prototype;
  return isRecord(prototype) && isFunction(prototype.cancel);
}

function asNativeWorkspaceAddon(value: unknown): NativeWorkspaceAddon | undefined {
  if (!isRecord(value)) return undefined;
  const cancellationToken = value.CancellationToken;
  const openWorkspaceRoot = value.openWorkspaceRoot;
  if (!isCancellationTokenConstructor(cancellationToken) || !isFunction(openWorkspaceRoot)) return undefined;

  return Object.freeze({
    CancellationToken: cancellationToken as NativeWorkspaceAddon['CancellationToken'],
    openWorkspaceRoot(absoluteRoot: string, expectedDevice: string, expectedInode: string): NativeWorkspaceRoot {
      let root: unknown;
      try {
        root = Reflect.apply(openWorkspaceRoot, value, [absoluteRoot, expectedDevice, expectedInode]);
      } catch (error) {
        // Preserve the native module's already-sanitized domain errors. Do not attach loader paths.
        if (error instanceof Error && safeNativeErrorMessages.has(error.message)) throw error;
        throw new NativeWorkspaceUnavailableError();
      }
      if (!isRecord(root) || !isFunction(root.readFile) || !isFunction(root.listDirectory) || !isFunction(root.searchText) ||
          !isFunction(root.replaceFile) || !isFunction(root.rollbackFile) ||
          (root.createSkillFile !== undefined && !isFunction(root.createSkillFile)) ||
          (root.createFile !== undefined && !isFunction(root.createFile)) ||
          (root.removeCreatedFile !== undefined && !isFunction(root.removeCreatedFile)) ||
          (root.close !== undefined && !isFunction(root.close))) {
        throw new NativeWorkspaceUnavailableError();
      }
      return {
        readFile: (relativePath, maxBytes, cancellation) => Reflect.apply(root.readFile as (...args: unknown[]) => unknown, root, [relativePath, maxBytes, cancellation]) as Promise<Buffer>,
        listDirectory: (relativePath, maxEntries, cancellation) => Reflect.apply(root.listDirectory as (...args: unknown[]) => unknown, root, [relativePath, maxEntries, cancellation]) as Promise<NativeWorkspaceDirectoryPage>,
        searchText: (query, maxFiles, maxBytes, maxMatches, cancellation) => Reflect.apply(root.searchText as (...args: unknown[]) => unknown, root, [query, maxFiles, maxBytes, maxMatches, cancellation]) as Promise<NativeWorkspaceSearchPage>,
        replaceFile: (relativePath, expectedSha256, replacement, cancellation) => Reflect.apply(root.replaceFile as (...args: unknown[]) => unknown, root, [relativePath, expectedSha256, replacement, cancellation]) as Promise<NativeWorkspaceReplaceResult>,
        ...(root.createFile === undefined ? {} : { createFile: (path: string, content: Buffer, cancellation?: NativeWorkspaceCancellationToken) =>
          Reflect.apply(root.createFile as (...args: unknown[]) => unknown, root, [path, content, cancellation]) as Promise<NativeCreatedFile> }),
        ...(root.removeCreatedFile === undefined ? {} : { removeCreatedFile: (path: string, hash: string, identity: string, cancellation?: NativeWorkspaceCancellationToken) =>
          Reflect.apply(root.removeCreatedFile as (...args: unknown[]) => unknown, root, [path, hash, identity, cancellation]) as Promise<void> }),
        ...(root.createSkillFile === undefined ? {} : { createSkillFile: (name: string, content: Buffer, cancellation?: NativeWorkspaceCancellationToken) =>
          Reflect.apply(root.createSkillFile as (...args: unknown[]) => unknown, root, [name, content, cancellation]) as Promise<string> }),
        rollbackFile: (rollbackId, expectedCurrentSha256, cancellation) => Reflect.apply(root.rollbackFile as (...args: unknown[]) => unknown, root, [rollbackId, expectedCurrentSha256, cancellation]) as Promise<NativeWorkspaceReplaceResult>,
        ...(root.close === undefined ? {} : { close: () => { Reflect.apply(root.close as (...args: unknown[]) => unknown, root, []); } }),
      };
    },
  });
}

function isAbsoluteWindowsAddonPath(path: string): boolean {
  if (path.includes('\0') || !win32.isAbsolute(path) || win32.extname(path).toLowerCase() !== '.node') return false;
  const root = win32.parse(path).root;
  if (!/^[A-Za-z]:[\\/]$/.test(root)) return false;
  const remainder = path.slice(root.length);
  return !remainder.includes(':') && !remainder.split(/[\\/]/).some(part => part === '.' || part === '..');
}

/**
 * Lazily loads the Windows-only native workspace capability. The configured path is tried first,
 * followed by fixed build locations relative to this repository module. Error details and paths
 * are deliberately discarded at the boundary.
 */
export function loadNativeWorkspaceAddon(options: NativeWorkspaceLoadOptions = {}): NativeWorkspaceAddon | undefined {
  const platform = options.platform ?? process.platform;
  if (platform !== 'win32') return undefined;

  const loader = options.loadAddon ?? ((absolutePath: string): unknown => requireFromModule(absolutePath) as unknown);
  const candidates: string[] = [];
  const configuredPath = (options.env ?? process.env).ECHA_WORKSPACE_FS_ADDON_PATH;
  if (configuredPath && isAbsoluteWindowsAddonPath(configuredPath)) candidates.push(configuredPath);
  candidates.push(...trustedRepositoryBuildPaths());

  for (const candidate of new Set(candidates)) {
    if (!isAbsoluteWindowsAddonPath(candidate)) continue;
    try {
      const addon = asNativeWorkspaceAddon(loader(candidate));
      if (addon) return addon;
    } catch {
      // Try the next trusted candidate. Never propagate native loader details or paths.
    }
  }

  throw new NativeWorkspaceUnavailableError();
}
