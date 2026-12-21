import { Hono } from 'hono';
import { Value } from 'typebox/value';
import { gitPrepareInput, gitApproveInput, gitCommitInput, gitStatusResponse, gitPrepareResponse, gitApproveResponse, gitRevokeResponse, gitCommitResponse, gitHistoryResponse, gitCommitFilesResponse, gitHistoricalDiffResponse, gitWorktreesResponse, gitDivergenceResponse, gitLocalFetchPreview, gitLocalFetchApprovalInput, gitLocalFetchApproval, gitLocalFetchInput, gitLocalFetchResult } from './workspace-git-contracts.js';
import type { Store } from './storage.js';
import type { WorkspaceDirectoryIdentity } from './workspace-boundary.js';
import { inspectWorkspaceGit } from './workspace-git-status.js';
import { readWorkspaceGitHistory } from './workspace-git-history.js';
import { readWorkspaceGitCommitFiles } from './workspace-git-commit-files.js';
import { readWorkspaceHistoricalDiff } from './workspace-git-historical-diff.js';
import { inspectWorkspaceGitWorktrees } from './workspace-git-worktrees.js';
import { inspectWorkspaceGitDivergence } from './workspace-git-divergence.js';
import { prepareWorkspaceLocalFetch, executeWorkspaceLocalFetch, WorkspaceLocalFetchApprovals } from './workspace-git-local-fetch.js';
import { prepareWorkspaceGitCommit } from './workspace-git-prepare.js';
import { executeWorkspaceGitCommit, validCommitMessage, WorkspaceGitCommitApprovals } from './workspace-git-commit.js';
import type { NativeWorkspaceAddon, NativeWorkspaceRoot } from './native-workspace.js';
import { assertProjectCapability, getProjectPermissions } from './project-permissions.js';

type OpenWorkspace = (projectId: string, taskId: string) => Promise<{ identity: WorkspaceDirectoryIdentity; capability: NativeWorkspaceRoot; addon: NativeWorkspaceAddon }>;

/** Mount behind the existing authenticated gateway. Workspace selection is resolved server-side. */
export function createWorkspaceGitApi(store: Store, openWorkspace: OpenWorkspace) {
  const app = new Hono();
  const approvals = new WorkspaceGitCommitApprovals();
  const fetchApprovals = new WorkspaceLocalFetchApprovals();
  // Host configuration binds a local source to exactly one project. Request
  // bodies and URLs cannot select a source or transport.
  const localSource = (projectId: string) => process.env.ECHA_LOCAL_GIT_PROJECT_ID === projectId ? process.env.ECHA_LOCAL_GIT_SOURCE : undefined;
  const fetchError = (error: unknown) => error instanceof Error ? error.message : '';
  app.get('/v1/projects/:projectId/tasks/:taskId/workspace/git-local-fetch-preview', async c => {
    const projectId = c.req.param('projectId'), taskId = c.req.param('taskId');
    if (!store.getTask(projectId, taskId)) return c.json({ error: 'TASK_NOT_FOUND' }, 404);
    if (new URL(c.req.url).search) return c.json({ error: 'INVALID_WORKSPACE_REQUEST' }, 400);
    try {
      const { identity, capability } = await openWorkspace(projectId, taskId);
      try {
        const { preview } = await prepareWorkspaceLocalFetch(identity, localSource(projectId), c.req.raw.signal);
        c.header('cache-control', 'private, no-store');
        return Value.Check(gitLocalFetchPreview, preview) ? c.json(preview) : c.json({ error: 'WORKSPACE_GIT_CONTRACT_INVALID' }, 502);
      } finally { capability.close?.(); }
    } catch (error) {
      if (fetchError(error) === 'GIT_LOCAL_SOURCE_UNCONFIGURED') return c.json({ error: 'GIT_LOCAL_SOURCE_UNCONFIGURED' }, 409);
      return c.json({ error: 'WORKSPACE_GIT_UNAVAILABLE' }, 503);
    }
  });
  app.post('/v1/projects/:projectId/tasks/:taskId/workspace/git-local-fetch-approvals', async c => {
    const projectId = c.req.param('projectId'), taskId = c.req.param('taskId');
    if (!store.getTask(projectId, taskId)) return c.json({ error: 'TASK_NOT_FOUND' }, 404);
    try { assertProjectCapability(store.db, projectId, 'workspace.write'); }
    catch { return c.json({ error: 'PROJECT_PERMISSION_DENIED' }, 403); }
    const permissionRevision = getProjectPermissions(store.db, projectId)!.revision;
    if (new URL(c.req.url).search) return c.json({ error: 'INVALID_WORKSPACE_REQUEST' }, 400);
    const body: unknown = await c.req.json().catch(() => null);
    if (!Value.Check(gitLocalFetchApprovalInput, body)) return c.json({ error: 'INVALID_WORKSPACE_REQUEST' }, 400);
    try {
      const { identity, capability } = await openWorkspace(projectId, taskId);
      try {
        const { binding } = await prepareWorkspaceLocalFetch(identity, localSource(projectId), c.req.raw.signal);
        if (binding.fingerprint !== body.fingerprint) return c.json({ error: 'GIT_FETCH_APPROVAL_STALE' }, 409);
        assertProjectCapability(store.db, projectId, 'workspace.write');
        if (getProjectPermissions(store.db, projectId)!.revision !== permissionRevision) return c.json({ error: 'GIT_FETCH_APPROVAL_STALE' }, 409);
        const result = { approvalId: fetchApprovals.issue(projectId, taskId, binding, permissionRevision), expiresInSeconds: 300 as const };
        c.header('cache-control', 'private, no-store');
        return Value.Check(gitLocalFetchApproval, result) ? c.json(result, 201) : c.json({ error: 'WORKSPACE_GIT_CONTRACT_INVALID' }, 502);
      } finally { capability.close?.(); }
    } catch { return c.json({ error: 'WORKSPACE_GIT_UNAVAILABLE' }, 503); }
  });
  app.delete('/v1/projects/:projectId/tasks/:taskId/workspace/git-local-fetch-approvals/:approvalId', c => {
    const projectId = c.req.param('projectId'), taskId = c.req.param('taskId');
    if (!store.getTask(projectId, taskId)) return c.json({ error: 'TASK_NOT_FOUND' }, 404);
    if (new URL(c.req.url).search) return c.json({ error: 'INVALID_WORKSPACE_REQUEST' }, 400);
    return c.json({ revoked: fetchApprovals.revoke(c.req.param('approvalId'), projectId, taskId) });
  });
  app.post('/v1/projects/:projectId/tasks/:taskId/workspace/git-local-fetch', async c => {
    const projectId = c.req.param('projectId'), taskId = c.req.param('taskId');
    if (!store.getTask(projectId, taskId)) return c.json({ error: 'TASK_NOT_FOUND' }, 404);
    try { assertProjectCapability(store.db, projectId, 'workspace.write'); }
    catch { return c.json({ error: 'PROJECT_PERMISSION_DENIED' }, 403); }
    if (new URL(c.req.url).search) return c.json({ error: 'INVALID_WORKSPACE_REQUEST' }, 400);
    const body: unknown = await c.req.json().catch(() => null);
    if (!Value.Check(gitLocalFetchInput, body)) return c.json({ error: 'INVALID_WORKSPACE_REQUEST' }, 400);
    const permissionRevision = getProjectPermissions(store.db, projectId)!.revision;
    try {
      const binding = fetchApprovals.consume(body.approvalId, projectId, taskId, permissionRevision);
      const { identity, capability } = await openWorkspace(projectId, taskId);
      try {
        if (identity.path !== binding.workspace.path || identity.device !== binding.workspace.device || identity.inode !== binding.workspace.inode) {
          return c.json({ error: 'GIT_FETCH_APPROVAL_STALE' }, 409);
        }
        assertProjectCapability(store.db, projectId, 'workspace.write');
        const result = await executeWorkspaceLocalFetch(binding, localSource(projectId), c.req.raw.signal,
          () => {
            assertProjectCapability(store.db, projectId, 'workspace.write');
            if (getProjectPermissions(store.db, projectId)!.revision !== permissionRevision) throw new Error('GIT_FETCH_APPROVAL_STALE');
          });
        c.header('cache-control', 'private, no-store');
        return Value.Check(gitLocalFetchResult, result) ? c.json(result) : c.json({ error: 'WORKSPACE_GIT_CONTRACT_INVALID' }, 502);
      } finally { capability.close?.(); }
    } catch (error) {
      const code = fetchError(error);
      if (code === 'PROJECT_PERMISSION_DENIED') return c.json({ error: code }, 403);
      if (code === 'GIT_FETCH_APPROVAL_INVALID') return c.json({ error: code }, 403);
      if (code === 'GIT_FETCH_APPROVAL_STALE') return c.json({ error: code }, 409);
      return c.json({ error: 'WORKSPACE_GIT_UNAVAILABLE' }, 503);
    }
  });
  app.get('/v1/projects/:projectId/tasks/:taskId/workspace/git-divergence', async c => {
    const projectId = c.req.param('projectId'), taskId = c.req.param('taskId');
    if (!store.getTask(projectId, taskId)) return c.json({ error: 'TASK_NOT_FOUND' }, 404);
    if (new URL(c.req.url).search) return c.json({ error: 'INVALID_WORKSPACE_REQUEST' }, 400);
    try {
      const { identity, capability } = await openWorkspace(projectId, taskId);
      try {
        const result = await inspectWorkspaceGitDivergence(identity, c.req.raw.signal);
        c.header('cache-control', 'private, no-store');
        return Value.Check(gitDivergenceResponse, result) ? c.json(result) : c.json({ error: 'WORKSPACE_GIT_CONTRACT_INVALID' }, 502);
      } finally { capability.close?.(); }
    } catch (error) {
      if (error instanceof Error && ['WORKSPACE_ROOT_CHANGED', 'GIT_HISTORY_CHANGED'].includes(error.message)) return c.json({ error: error.message }, 409);
      return c.json({ error: 'WORKSPACE_GIT_UNAVAILABLE' }, 503);
    }
  });
  app.get('/v1/projects/:projectId/tasks/:taskId/workspace/git-worktrees', async c => {
    const projectId = c.req.param('projectId'), taskId = c.req.param('taskId');
    if (!store.getTask(projectId, taskId)) return c.json({ error: 'TASK_NOT_FOUND' }, 404);
    if (new URL(c.req.url).search) return c.json({ error: 'INVALID_WORKSPACE_REQUEST' }, 400);
    try {
      const { identity, capability } = await openWorkspace(projectId, taskId);
      try {
        const result = await inspectWorkspaceGitWorktrees(identity, c.req.raw.signal);
        c.header('cache-control', 'private, no-store');
        return Value.Check(gitWorktreesResponse, result) ? c.json(result) : c.json({ error: 'WORKSPACE_GIT_CONTRACT_INVALID' }, 502);
      } finally { capability.close?.(); }
    } catch (error) {
      if (error instanceof Error && error.message === 'WORKSPACE_ROOT_CHANGED') return c.json({ error: error.message }, 409);
      return c.json({ error: 'WORKSPACE_GIT_UNAVAILABLE' }, 503);
    }
  });
  app.get('/v1/projects/:projectId/tasks/:taskId/workspace/git-historical-diff', async c => {
    const projectId = c.req.param('projectId'), taskId = c.req.param('taskId');
    if (!store.getTask(projectId, taskId)) return c.json({ error: 'TASK_NOT_FOUND' }, 404);
    const query = new URL(c.req.url).searchParams, commit = query.get('commit'), head = query.get('head'), path = query.get('path');
    const valid = (value: string | null): value is string => !!value && /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u.test(value);
    if ([...query.keys()].some(key => !['commit', 'head', 'path'].includes(key) || query.getAll(key).length !== 1) ||
        !valid(commit) || !valid(head) || commit.length !== head.length || !path || path.length > 1000) return c.json({ error: 'GIT_HISTORICAL_DIFF_INVALID' }, 400);
    try {
      const { identity, capability } = await openWorkspace(projectId, taskId);
      try {
        const result = await readWorkspaceHistoricalDiff(identity, c.req.raw.signal, commit, head, path);
        c.header('cache-control', 'private, no-store');
        return Value.Check(gitHistoricalDiffResponse, result) ? c.json(result) : c.json({ error: 'WORKSPACE_GIT_CONTRACT_INVALID' }, 502);
      } finally { capability.close?.(); }
    } catch (error) {
      const code = error instanceof Error ? error.message : '';
      if (code === 'GIT_HISTORICAL_DIFF_INVALID') return c.json({ error: code }, 400);
      if (['GIT_HISTORY_CHANGED', 'GIT_COMMIT_NOT_IN_HISTORY', 'GIT_HISTORICAL_DIFF_UNAVAILABLE', 'GIT_HISTORICAL_DIFF_TOO_LARGE', 'WORKSPACE_PRIVATE_CONTENT_BLOCKED', 'WORKSPACE_ROOT_CHANGED'].includes(code)) return c.json({ error: code }, 409);
      return c.json({ error: 'WORKSPACE_GIT_UNAVAILABLE' }, 503);
    }
  });
  app.get('/v1/projects/:projectId/tasks/:taskId/workspace/git-commit-files', async c => {
    const projectId = c.req.param('projectId'), taskId = c.req.param('taskId');
    if (!store.getTask(projectId, taskId)) return c.json({ error: 'TASK_NOT_FOUND' }, 404);
    const query = new URL(c.req.url).searchParams, commit = query.get('commit'), head = query.get('head');
    const valid = (value: string | null): value is string => !!value && /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u.test(value);
    if ([...query.keys()].some(key => !['commit', 'head'].includes(key) || query.getAll(key).length !== 1) || !valid(commit) || !valid(head) || commit.length !== head.length) {
      return c.json({ error: 'GIT_COMMIT_FILES_INVALID' }, 400);
    }
    try {
      const { identity, capability } = await openWorkspace(projectId, taskId);
      try {
        const result = await readWorkspaceGitCommitFiles(identity, c.req.raw.signal, commit, head);
        c.header('cache-control', 'private, no-store');
        return Value.Check(gitCommitFilesResponse, result) ? c.json(result) : c.json({ error: 'WORKSPACE_GIT_CONTRACT_INVALID' }, 502);
      } finally { capability.close?.(); }
    } catch (error) {
      const code = error instanceof Error ? error.message : '';
      if (code === 'GIT_HISTORY_CHANGED' || code === 'GIT_COMMIT_NOT_IN_HISTORY' || code === 'WORKSPACE_ROOT_CHANGED') return c.json({ error: code }, 409);
      return c.json({ error: 'WORKSPACE_GIT_UNAVAILABLE' }, 503);
    }
  });
  app.get('/v1/projects/:projectId/tasks/:taskId/workspace/git-history', async c => {
    const projectId = c.req.param('projectId'), taskId = c.req.param('taskId');
    if (!store.getTask(projectId, taskId)) return c.json({ error: 'TASK_NOT_FOUND' }, 404);
    const query = new URL(c.req.url).searchParams;
    const offset = query.get('offset') ?? '0', head = query.get('head') ?? undefined;
    if ([...query.keys()].some(key => !['offset', 'head'].includes(key) || query.getAll(key).length !== 1) ||
        !/^(?:0|[1-9]\d{0,2})$/u.test(offset) || (head !== undefined && !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u.test(head))) {
      return c.json({ error: 'INVALID_WORKSPACE_REQUEST' }, 400);
    }
    try {
      const { identity, capability } = await openWorkspace(projectId, taskId);
      try {
        const result = await readWorkspaceGitHistory(identity, c.req.raw.signal, Number(offset), head);
        c.header('cache-control', 'private, no-store');
        return Value.Check(gitHistoryResponse, result) ? c.json(result) : c.json({ error: 'WORKSPACE_GIT_CONTRACT_INVALID' }, 502);
      } finally { capability.close?.(); }
    } catch (error) {
      const code = error instanceof Error ? error.message : '';
      if (code === 'GIT_HISTORY_INVALID') return c.json({ error: code }, 400);
      if (code === 'GIT_HISTORY_CHANGED' || code === 'WORKSPACE_ROOT_CHANGED') return c.json({ error: code }, 409);
      return c.json({ error: 'WORKSPACE_GIT_UNAVAILABLE' }, 503);
    }
  });
  app.get('/v1/projects/:projectId/tasks/:taskId/workspace/git-status', async c => {
    const projectId = c.req.param('projectId'), taskId = c.req.param('taskId');
    if (!store.getTask(projectId, taskId)) return c.json({ error: 'TASK_NOT_FOUND' }, 404);
    if (new URL(c.req.url).search) return c.json({ error: 'INVALID_WORKSPACE_REQUEST' }, 400);
    try {
      const { identity, capability } = await openWorkspace(projectId, taskId);
      try {
        const status = await inspectWorkspaceGit(identity, c.req.raw.signal);
        c.header('cache-control', 'private, no-store');
        return Value.Check(gitStatusResponse, status) ? c.json(status) : c.json({ error: 'WORKSPACE_GIT_CONTRACT_INVALID' }, 502);
      } finally { capability.close?.(); }
    } catch (error) {
      const code = error instanceof Error ? error.message : '';
      if (code === 'WORKSPACE_GIT_UNSAFE_CONFIG' || code === 'WORKSPACE_ROOT_CHANGED') return c.json({ error: code }, 409);
      return c.json({ error: 'WORKSPACE_GIT_UNAVAILABLE' }, 503);
    }
  });
  app.post('/v1/projects/:projectId/tasks/:taskId/workspace/git-prepare', async c => {
    const projectId = c.req.param('projectId'), taskId = c.req.param('taskId');
    if (!store.getTask(projectId, taskId)) return c.json({ error: 'TASK_NOT_FOUND' }, 404);
    if (new URL(c.req.url).search) return c.json({ error: 'INVALID_WORKSPACE_REQUEST' }, 400);
    const body: unknown = await c.req.json().catch(() => null);
    if (!Value.Check(gitPrepareInput, body)) return c.json({ error: 'INVALID_WORKSPACE_REQUEST' }, 400);
    try {
      const { identity, capability, addon } = await openWorkspace(projectId, taskId);
      try {
        const result = await prepareWorkspaceGitCommit(store, projectId, taskId, identity, capability, addon, body.patchIds, c.req.raw.signal);
        c.header('cache-control', 'private, no-store');
        return Value.Check(gitPrepareResponse, result) ? c.json(result) : c.json({ error: 'WORKSPACE_GIT_CONTRACT_INVALID' }, 502);
      } finally { capability.close?.(); }
    } catch (error) {
      const code = error instanceof Error ? error.message : '';
      if (['GIT_PREPARATION_REQUIRES_CLEAN_INDEX', 'GIT_PREPARATION_CHANGED', 'GIT_PATCH_NOT_ELIGIBLE',
        'GIT_PATCH_INTEGRITY_FAILED', 'GIT_PATCH_CHANGED', 'GIT_PATCH_INCLUDES_PREEXISTING_CHANGES', 'WORKSPACE_ROOT_CHANGED'].includes(code)) {
        return c.json({ error: code }, 409);
      }
      return c.json({ error: 'WORKSPACE_GIT_UNAVAILABLE' }, 503);
    }
  });
  app.post('/v1/projects/:projectId/tasks/:taskId/workspace/git-commit-approvals', async c => {
    const projectId = c.req.param('projectId'), taskId = c.req.param('taskId');
    if (!store.getTask(projectId, taskId)) return c.json({ error: 'TASK_NOT_FOUND' }, 404);
    try { assertProjectCapability(store.db, projectId, 'workspace.write'); }
    catch { return c.json({ error: 'PROJECT_PERMISSION_DENIED' }, 403); }
    const permissionRevision = getProjectPermissions(store.db, projectId)!.revision;
    if (new URL(c.req.url).search) return c.json({ error: 'INVALID_WORKSPACE_REQUEST' }, 400);
    const body: unknown = await c.req.json().catch(() => null);
    if (!Value.Check(gitApproveInput, body) || !validCommitMessage(body.message)) return c.json({ error: 'INVALID_WORKSPACE_REQUEST' }, 400);
    try {
      const { identity, capability, addon } = await openWorkspace(projectId, taskId);
      try {
        const prepared = await prepareWorkspaceGitCommit(store, projectId, taskId, identity, capability, addon, body.patchIds, c.req.raw.signal);
        if (prepared.fingerprint !== body.fingerprint) return c.json({ error: 'GIT_APPROVAL_STALE' }, 409);
        try { assertProjectCapability(store.db, projectId, 'workspace.write'); }
        catch { return c.json({ error: 'PROJECT_PERMISSION_DENIED' }, 403); }
        if (getProjectPermissions(store.db, projectId)!.revision !== permissionRevision) return c.json({ error: 'GIT_APPROVAL_STALE' }, 409);
        const approvalId = approvals.issue({ projectId, taskId, identity, patchIds: body.patchIds, fingerprint: body.fingerprint, message: body.message,
          permissionRevision });
        c.header('cache-control', 'private, no-store');
        const result = { approvalId, expiresInSeconds: 300 };
        return Value.Check(gitApproveResponse, result) ? c.json(result, 201) : c.json({ error: 'WORKSPACE_GIT_CONTRACT_INVALID' }, 502);
      } finally { capability.close?.(); }
    } catch { return c.json({ error: 'WORKSPACE_GIT_PREPARATION_FAILED' }, 409); }
  });
  app.delete('/v1/projects/:projectId/tasks/:taskId/workspace/git-commit-approvals/:approvalId', c => {
    const projectId = c.req.param('projectId'), taskId = c.req.param('taskId'), approvalId = c.req.param('approvalId');
    if (!store.getTask(projectId, taskId)) return c.json({ error: 'TASK_NOT_FOUND' }, 404);
    if (new URL(c.req.url).search || !/^[a-f0-9-]{36}$/u.test(approvalId)) return c.json({ error: 'INVALID_WORKSPACE_REQUEST' }, 400);
    c.header('cache-control', 'private, no-store');
    const result = { revoked: approvals.revoke(approvalId, projectId, taskId) };
    return Value.Check(gitRevokeResponse, result) ? c.json(result) : c.json({ error: 'WORKSPACE_GIT_CONTRACT_INVALID' }, 502);
  });
  app.post('/v1/projects/:projectId/tasks/:taskId/workspace/git-commit', async c => {
    const projectId = c.req.param('projectId'), taskId = c.req.param('taskId');
    if (!store.getTask(projectId, taskId)) return c.json({ error: 'TASK_NOT_FOUND' }, 404);
    try { assertProjectCapability(store.db, projectId, 'workspace.write'); }
    catch { return c.json({ error: 'PROJECT_PERMISSION_DENIED' }, 403); }
    if (new URL(c.req.url).search) return c.json({ error: 'INVALID_WORKSPACE_REQUEST' }, 400);
    const body: unknown = await c.req.json().catch(() => null);
    if (!Value.Check(gitCommitInput, body)) return c.json({ error: 'INVALID_WORKSPACE_REQUEST' }, 400);
    let approval: ReturnType<typeof approvals.consume>;
    try { approval = approvals.consume(body.approvalId, projectId, taskId, getProjectPermissions(store.db, projectId)!.revision); }
    catch { return c.json({ error: 'GIT_APPROVAL_INVALID' }, 403); }
    try {
      const { identity, capability, addon } = await openWorkspace(projectId, taskId);
      try {
        const result = await executeWorkspaceGitCommit(store, approval, identity, capability, addon, c.req.raw.signal);
        c.header('cache-control', 'private, no-store');
        return Value.Check(gitCommitResponse, result) ? c.json(result) : c.json({ error: 'WORKSPACE_GIT_CONTRACT_INVALID' }, 502);
      } finally { capability.close?.(); }
    } catch { return c.json({ error: 'WORKSPACE_GIT_COMMIT_FAILED' }, 409); }
  });
  return app;
}
