import { createHash } from 'node:crypto';
import type { NativeWorkspaceRoot } from './native-workspace.js';
import type { WorkspaceDirectoryIdentity } from './workspace-boundary.js';
import { validateWorkspaceBrowserPath } from './workspace-browser.js';
import { isSearchableWorkspaceFile } from './workspace-policy.js';

/** An absent entry and an empty file have different meanings for a creation. */
export async function workspaceFileHash(capability: NativeWorkspaceRoot, path: string): Promise<string | null> {
  try { return createHash('sha256').update(await capability.readFile(path, 65_536)).digest('hex'); }
  catch (error) {
    if (error instanceof Error && error.message === 'WORKSPACE_PATH_NOT_FOUND') return null;
    throw error;
  }
}

export async function assertNewWorkspaceFile(identity: WorkspaceDirectoryIdentity, capability: NativeWorkspaceRoot, supplied: string): Promise<string> {
  const path = validateWorkspaceBrowserPath(identity, supplied, false);
  if (!isSearchableWorkspaceFile(path)) throw new Error('WORKSPACE_FILE_TYPE_UNSUPPORTED');
  if (!capability.createFile || !capability.removeCreatedFile) throw new Error('NATIVE_WORKSPACE_FS_UNAVAILABLE');
  const parts = path.split('/');
  const name = parts.pop()!;
  const parent = await capability.listDirectory(parts.join('/'), 512);
  if (parent.truncated || parent.entries.some(entry => entry.name.toLowerCase() === name.toLowerCase())) throw new Error('PATCH_PRECONDITION_FAILED');
  if (await workspaceFileHash(capability, path) !== null) throw new Error('PATCH_PRECONDITION_FAILED');
  return path;
}
