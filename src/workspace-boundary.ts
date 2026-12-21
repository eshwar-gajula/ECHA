import { realpath, stat } from 'node:fs/promises';

export type WorkspaceDirectoryIdentity = {
  path: string;
  device: string;
  inode: string;
};

/** Capture a stable canonical directory identity while checking that its path did not move. */
export async function captureWorkspaceDirectoryIdentity(path: string): Promise<WorkspaceDirectoryIdentity | undefined> {
  try {
    const canonicalPath = await realpath(path);
    const before = await stat(canonicalPath, { bigint: true });
    if (!before.isDirectory()) return undefined;
    const canonicalAfter = await realpath(path);
    const after = await stat(canonicalPath, { bigint: true });
    if (canonicalAfter !== canonicalPath || !after.isDirectory() || before.dev !== after.dev || before.ino !== after.ino) return undefined;
    return { path: canonicalPath, device: before.dev.toString(), inode: before.ino.toString() };
  } catch { return undefined; }
}

/** Reject a directory path that was moved, replaced, or redirected after authorization. */
export async function assertWorkspaceDirectoryIdentity(identity: WorkspaceDirectoryIdentity): Promise<void> {
  try {
    const canonicalPath = await realpath(identity.path);
    const current = await stat(identity.path, { bigint: true });
    if (canonicalPath !== identity.path || !current.isDirectory() || current.dev.toString() !== identity.device || current.ino.toString() !== identity.inode) {
      throw new Error('WORKSPACE_ROOT_CHANGED');
    }
  } catch (error) {
    if (error instanceof Error && error.message === 'WORKSPACE_ROOT_CHANGED') throw error;
    throw new Error('WORKSPACE_ROOT_CHANGED');
  }
}
