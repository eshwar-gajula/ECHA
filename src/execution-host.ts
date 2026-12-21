import { arch, availableParallelism, freemem, hostname, platform, release, totalmem } from 'node:os';
import { assertWorkspaceDirectoryIdentity, type WorkspaceDirectoryIdentity } from './workspace-boundary.js';

export type LocalExecutionHost = {
  location: 'local';
  host: string;
  os: string;
  release: string;
  architecture: string;
  logicalParallelism: number;
  memoryTotalBytes: number;
  memoryFreeBytes: number;
  workingDirectory: string;
  permissions: { workspaceRead: true; fileChanges: 'review-required'; terminal: 'explicit-approval' };
};

/** Describe the local server and the exact directory already authorized for this task. */
export async function describeLocalExecutionHost(identity: WorkspaceDirectoryIdentity, signal: AbortSignal): Promise<LocalExecutionHost> {
  signal.throwIfAborted();
  await assertWorkspaceDirectoryIdentity(identity);
  const result: LocalExecutionHost = {
    location: 'local', host: hostname(), os: platform(), release: release(), architecture: arch(),
    logicalParallelism: availableParallelism(), memoryTotalBytes: totalmem(), memoryFreeBytes: freemem(),
    workingDirectory: identity.path,
    permissions: { workspaceRead: true, fileChanges: 'review-required', terminal: 'explicit-approval' }
  };
  signal.throwIfAborted();
  await assertWorkspaceDirectoryIdentity(identity);
  return result;
}
