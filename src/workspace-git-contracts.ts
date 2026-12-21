import { Type } from 'typebox';

const strict = { additionalProperties: false };
const text = Type.String();
const hash = Type.String({ pattern: '^[a-f0-9]{64}$' });
const oid = Type.String({ pattern: '^(?:[a-f0-9]{40}|[a-f0-9]{64})$' });
const id = Type.String({ minLength: 1, maxLength: 128, pattern: '^[a-zA-Z0-9_-]+$' });
const approvalId = Type.String({ pattern: '^[a-f0-9-]{36}$' });
const count = Type.Integer({ minimum: 0 });
const patchIds = Type.Array(id, { minItems: 1, maxItems: 16, uniqueItems: true });
export const gitPrepareInput = Type.Object({ patchIds }, strict);
export const gitApproveInput = Type.Object({ patchIds, fingerprint: hash,
  message: Type.String({ minLength: 1, maxLength: 200 }) }, strict);
export const gitCommitInput = Type.Object({ approvalId }, strict);
export const gitStatusResponse = Type.Object({ branch: Type.Union([Type.String({ maxLength: 200 }), Type.Null()]),
  head: Type.Union([oid, Type.Null()]), branches: Type.Array(Type.String({ maxLength: 200 }), { maxItems: 128 }),
  worktreeCount: count, entries: Type.Array(Type.Object({ path: Type.String({ minLength: 1, maxLength: 1000 }),
    index: Type.String({ minLength: 1, maxLength: 1 }), working: Type.String({ minLength: 1, maxLength: 1 }),
    conflict: Type.Boolean() }, strict), { maxItems: 256 }), conflicts: count, hiddenEntries: count, stagedEntries: count }, strict);
export const gitPrepareResponse = Type.Object({ branch: Type.String({ minLength: 1, maxLength: 200 }), head: oid, files: Type.Array(Type.Object({ patchId: id,
  path: Type.String({ minLength: 1, maxLength: 1000 }), originalSha256: hash, updatedSha256: hash }, strict), { minItems: 1, maxItems: 16 }),
  fingerprint: hash, indexUnmodified: Type.Literal(true) }, strict);
export const gitApproveResponse = Type.Object({ approvalId, expiresInSeconds: Type.Literal(300) }, strict);
export const gitRevokeResponse = Type.Object({ revoked: Type.Boolean() }, strict);
export const gitHistoryResponse = Type.Object({ head: oid, commits: Type.Array(Type.Object({ hash: oid,
  parents: Type.Array(oid, { maxItems: 32 }), author: Type.Union([Type.String({ maxLength: 300 }), Type.Null()]),
  date: text, subject: Type.Union([Type.String({ maxLength: 300 }), Type.Null()]) }, strict), { maxItems: 20 }),
  nextOffset: Type.Union([Type.Integer({ minimum: 20, maximum: 980 }), Type.Null()]) }, strict);
export const gitCommitFilesResponse = Type.Object({ head: oid, commit: oid, firstParent: Type.Union([oid, Type.Null()]),
  files: Type.Array(Type.Object({ path: Type.String({ minLength: 1, maxLength: 1000 }),
    status: Type.Union(['A', 'D', 'M', 'T'].map(value => Type.Literal(value))) }, strict), { maxItems: 256 }), withheld: count }, strict);
export const gitHistoricalDiffResponse = Type.Object({ head: oid, commit: oid, firstParent: Type.Union([oid, Type.Null()]),
  path: Type.String({ minLength: 1, maxLength: 1000 }), status: Type.Union(['A', 'D', 'M'].map(value => Type.Literal(value))),
  lines: Type.Array(Type.Object({ kind: Type.Union(['context', 'removed', 'added'].map(value => Type.Literal(value))),
    oldLine: Type.Union([Type.Integer({ minimum: 1 }), Type.Null()]), newLine: Type.Union([Type.Integer({ minimum: 1 }), Type.Null()]),
    text: Type.String({ maxLength: 65536 }), ending: Type.Union(['lf', 'crlf', 'none'].map(value => Type.Literal(value))) }, strict), { maxItems: 500 }),
  truncated: Type.Boolean(), beforeEndsWithNewline: Type.Boolean(), afterEndsWithNewline: Type.Boolean() }, strict);
export const gitWorktreesResponse = Type.Object({ worktrees: Type.Array(Type.Object({
  number: Type.Integer({ minimum: 1, maximum: 128 }), current: Type.Boolean(), head: Type.Union([oid, Type.Null()]),
  branch: Type.Union([Type.String({ maxLength: 200 }), Type.Null()]), detached: Type.Boolean(), bare: Type.Boolean(),
  locked: Type.Boolean(), prunable: Type.Boolean() }, strict), { maxItems: 128 }), truncated: Type.Boolean() }, strict);
export const gitDivergenceResponse = Type.Object({
  state: Type.Union(['detached', 'no-upstream', 'tracking-missing', 'ready'].map(value => Type.Literal(value))),
  head: oid, branch: Type.Union([Type.String({ maxLength: 200 }), Type.Null()]),
  upstream: Type.Union([Type.String({ maxLength: 200 }), Type.Null()]), upstreamHead: Type.Union([oid, Type.Null()]),
  ahead: Type.Union([count, Type.Null()]), behind: Type.Union([count, Type.Null()]) }, strict);
export const gitLocalFetchPreview = Type.Object({ branch: Type.String({ minLength: 1, maxLength: 150 }),
  workspaceHead: oid, sourceHead: oid, previous: Type.Union([oid, Type.Null()]),
  targetRef: Type.String({ minLength: 1, maxLength: 180 }), fingerprint: hash }, strict);
export const gitLocalFetchApprovalInput = Type.Object({ fingerprint: hash }, strict);
export const gitLocalFetchApproval = Type.Object({ approvalId, expiresInSeconds: Type.Literal(300) }, strict);
export const gitLocalFetchInput = Type.Object({ approvalId }, strict);
export const gitLocalFetchResult = Type.Union([Type.Object({ status: Type.Literal('updated'), head: oid }, strict),
  Type.Object({ status: Type.Literal('uncertain') }, strict)]);
export const gitCommitResponse = Type.Union([
  Type.Object({ status: Type.Literal('committed'), commit: oid }, strict),
  Type.Object({ status: Type.Literal('uncertain'), commit: Type.Optional(oid) }, strict)
]);
const response = (description: string, schema: object) => ({ description, content: { 'application/json': { schema } } });
const error = (description: string) => response(description, Type.Object({ error: text }, strict));
const errors = { 400: error('Invalid request'), 401: error('Authentication required'), 403: error('Permission or approval denied'),
  404: error('Task not found'), 409: error('Git state changed or commit failed'), 502: error('Invalid result'), 503: error('Git unavailable') };
const params = [{ name: 'projectId', in: 'path', required: true, schema: text }, { name: 'taskId', in: 'path', required: true, schema: text }];
const base = '/v1/projects/{projectId}/tasks/{taskId}/workspace';
const body = (schema: object) => ({ required: true, content: { 'application/json': { schema } } });
export const workspaceGitOpenApiPaths = {
  [`${base}/git-local-fetch-preview`]: { parameters: params, get: { operationId: 'previewTaskWorkspaceLocalFetch',
    description: 'Previews the host-configured local source for this project. No network access occurs.',
    responses: { 200: response('Local fetch preview', gitLocalFetchPreview), ...errors } } },
  [`${base}/git-local-fetch-approvals`]: { parameters: params, post: { operationId: 'approveTaskWorkspaceLocalFetch',
    requestBody: body(gitLocalFetchApprovalInput), responses: { 201: response('One-use fetch approval', gitLocalFetchApproval), ...errors } } },
  [`${base}/git-local-fetch-approvals/{approvalId}`]: { parameters: [...params, { name: 'approvalId', in: 'path', required: true, schema: approvalId }],
    delete: { operationId: 'revokeTaskWorkspaceLocalFetch', responses: { 200: response('Revocation result', gitRevokeResponse), ...errors } } },
  [`${base}/git-local-fetch`]: { parameters: params, post: { operationId: 'fetchTaskWorkspaceLocalSource',
    requestBody: body(gitLocalFetchInput), description: 'Consumes an approval and updates only the dedicated local tracking ref.',
    responses: { 200: response('Local fetch outcome', gitLocalFetchResult), ...errors } } },
  [`${base}/git-divergence`]: { parameters: params, get: { operationId: 'getTaskWorkspaceGitDivergence',
    description: 'Compares local HEAD with its locally cached remote-tracking ref. No network access occurs.',
    responses: { 200: response('Local divergence preview', gitDivergenceResponse), ...errors } } },
  [`${base}/git-worktrees`]: { parameters: params, get: { operationId: 'getTaskWorkspaceGitWorktrees',
    description: 'Lists registered worktrees without exposing paths or granting access to them.',
    responses: { 200: response('Registered worktree inventory', gitWorktreesResponse), ...errors } } },
  [`${base}/git-history`]: { parameters: params, get: { operationId: 'getTaskWorkspaceGitHistory',
    description: 'Reads bounded commit metadata. Subsequent pages require the HEAD returned by the first page.',
    parameters: [{ name: 'offset', in: 'query', required: false, schema: Type.Integer({ minimum: 0, maximum: 980 }) },
      { name: 'head', in: 'query', required: false, schema: oid }],
    responses: { 200: response('Commit history page', gitHistoryResponse), ...errors } } },
  [`${base}/git-commit-files`]: { parameters: params, get: { operationId: 'getTaskWorkspaceGitCommitFiles',
    description: 'Reads first-parent changed paths for a commit in the most recent 1,000 reachable commits. HEAD must match the reviewed history page. Private paths are withheld.',
    parameters: [{ name: 'commit', in: 'query', required: true, schema: oid }, { name: 'head', in: 'query', required: true, schema: oid }],
    responses: { 200: response('Bounded commit changed paths', gitCommitFilesResponse), ...errors } } },
  [`${base}/git-historical-diff`]: { parameters: params, get: { operationId: 'getTaskWorkspaceGitHistoricalDiff',
    description: 'Compares bounded UTF-8 blobs for a disclosed changed path against the first parent of a reachable commit. Private content is withheld.',
    parameters: [{ name: 'commit', in: 'query', required: true, schema: oid }, { name: 'head', in: 'query', required: true, schema: oid },
      { name: 'path', in: 'query', required: true, schema: Type.String({ minLength: 1, maxLength: 1000 }) }],
    responses: { 200: response('Bounded historical line comparison', gitHistoricalDiffResponse), ...errors } } },
  [`${base}/git-status`]: { parameters: params, get: { operationId: 'getTaskWorkspaceGitStatus',
    description: 'Inspects bounded repository status with private paths withheld.', responses: { 200: response('Repository status', gitStatusResponse), ...errors } } },
  [`${base}/git-prepare`]: { parameters: params, post: { operationId: 'prepareTaskWorkspaceGitCommit', requestBody: body(gitPrepareInput),
    description: 'Prepares exact applied task patches against a clean index without writing Git state.', responses: { 200: response('Commit review fingerprint', gitPrepareResponse), ...errors } } },
  [`${base}/git-commit-approvals`]: { parameters: params, post: { operationId: 'approveTaskWorkspaceGitCommit', requestBody: body(gitApproveInput),
    description: 'Issues a short-lived single-use approval for the reviewed fingerprint and message.', responses: { 201: response('Commit approval', gitApproveResponse), ...errors } } },
  [`${base}/git-commit-approvals/{approvalId}`]: { parameters: [...params, { name: 'approvalId', in: 'path', required: true, schema: approvalId }],
    delete: { operationId: 'revokeTaskWorkspaceGitCommitApproval', responses: { 200: response('Revocation result', gitRevokeResponse), ...errors } } },
  [`${base}/git-commit`]: { parameters: params, post: { operationId: 'commitTaskWorkspaceGitChanges', requestBody: body(gitCommitInput),
    description: 'Consumes an approval. An uncertain result requires inspection of the repository before retrying.', responses: { 200: response('Commit outcome', gitCommitResponse), ...errors } } }
};
