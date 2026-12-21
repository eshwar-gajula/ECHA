import { createHash } from 'node:crypto';
import type { NativeWorkspaceAddon, NativeWorkspaceRoot } from './native-workspace.js';
import type { Store } from './storage.js';
import type { WorkspaceDirectoryIdentity } from './workspace-boundary.js';
import { readWorkspaceFile } from './workspace-browser.js';
import { readWorkspaceGitDiff } from './workspace-git-diff.js';
import { inspectWorkspaceGit } from './workspace-git-status.js';

/** Prepare only exact, applied task patches whose original bytes match HEAD.
 * No index or worktree mutations occur. Existing staged changes block preparation.
 */
export async function prepareWorkspaceGitCommit(store: Store, projectId: string, taskId: string,
  identity: WorkspaceDirectoryIdentity, capability: NativeWorkspaceRoot, addon: NativeWorkspaceAddon,
  patchIds: readonly string[], signal: AbortSignal) {
  if (!Array.isArray(patchIds) || patchIds.length < 1 || patchIds.length > 16 || new Set(patchIds).size !== patchIds.length ||
      patchIds.some(id => typeof id !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/u.test(id))) throw new Error('INVALID_GIT_PREPARATION');
  if (!store.getTask(projectId, taskId)) throw new Error('TASK_NOT_FOUND');
  const status = await inspectWorkspaceGit(identity, signal);
  // A detached HEAD cannot identify the branch the user is approving.
  if (!status.head || !status.branch || status.conflicts || status.stagedEntries) throw new Error('GIT_PREPARATION_REQUIRES_CLEAN_INDEX');
  const files: Array<{ patchId: string; path: string; originalSha256: string; updatedSha256: string }> = [];
  const paths = new Set<string>();
  for (const id of patchIds) {
    signal.throwIfAborted();
    const patch = store.getPatchProposal(projectId, id);
    if (!patch || patch.taskId !== taskId || patch.state !== 'applied' || paths.has(patch.path)) throw new Error('GIT_PATCH_NOT_ELIGIBLE');
    if (createHash('sha256').update(patch.oldContent).digest('hex') !== patch.originalSha256 ||
        createHash('sha256').update(patch.newContent).digest('hex') !== patch.updatedSha256) throw new Error('GIT_PATCH_INTEGRITY_FAILED');
    const current = await readWorkspaceFile(identity, capability, addon, patch.path, signal);
    if (current.sha256 !== patch.updatedSha256) throw new Error('GIT_PATCH_CHANGED');
    const diff = await readWorkspaceGitDiff(identity, capability, addon, patch.path, signal);
    if ((patch.operation === 'create' ? diff.tracked || diff.originalSha256 !== null : !diff.tracked || diff.originalSha256 !== patch.originalSha256) || diff.modifiedSha256 !== patch.updatedSha256) {
      throw new Error('GIT_PATCH_INCLUDES_PREEXISTING_CHANGES');
    }
    paths.add(patch.path);
    files.push({ patchId: id, path: patch.path, originalSha256: patch.originalSha256, updatedSha256: patch.updatedSha256 });
  }
  const final = await inspectWorkspaceGit(identity, signal);
  if (final.head !== status.head || final.branch !== status.branch || final.stagedEntries || final.conflicts) throw new Error('GIT_PREPARATION_CHANGED');
  const fingerprint = createHash('sha256').update(JSON.stringify(['echa-git-prepare-v2', status.branch, status.head, files])).digest('hex');
  return { branch: status.branch, head: status.head, files, fingerprint, indexUnmodified: true as const };
}
