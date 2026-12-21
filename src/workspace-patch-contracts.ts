import { Type } from 'typebox';

const strict = { additionalProperties: false };
const text = Type.String();
const hash = Type.String({ pattern: '^[a-f0-9]{64}$' });
const inputHash = Type.String({ pattern: '^[a-fA-F0-9]{64}$' });
const path = Type.String({ minLength: 1, maxLength: 1000 });
export const workspaceWriteApprovalInput = Type.Object({ path, originalSha256: inputHash, updatedSha256: inputHash }, strict);
export const workspaceWriteApprovalResponse = Type.Object({ approvalId: text, expiresInSeconds: Type.Literal(300) }, strict);
export const workspaceWriteRevocationResponse = Type.Object({ revoked: Type.Integer({ minimum: 0 }) }, strict);
export const patchReviewResponse = Type.Object({ id: text, taskId: text, path, operation: Type.Union([Type.Literal('replace'), Type.Literal('create')]), oldContent: Type.String({ maxLength: 65536 }),
  newContent: Type.String({ maxLength: 65536 }), originalSha256: hash, updatedSha256: hash, expiresAt: text,
  state: Type.Union([Type.Literal('pending'), Type.Literal('approved')]), grantExpiresAt: Type.Union([text, Type.Null()]) }, strict);
export const patchApplyResponse = Type.Object({ applied: Type.Literal(true), path, originalSha256: hash, updatedSha256: hash,
  rollbackAvailable: Type.Literal(true) }, strict);
export const patchRollbackResponse = Type.Object({ rolledBack: Type.Literal(true), path, restoredSha256: hash }, strict);
export const patchRejectResponse = Type.Object({ id: text, state: Type.Literal('rejected') }, strict);
export const patchRecoveryResponse = Type.Object({ id: text, state: Type.Union([Type.Literal('approved'), Type.Literal('applied'), Type.Literal('rolled-back')]) }, strict);
export const taskPatchReviewItem = Type.Object({ id: text, path, originalSha256: hash, updatedSha256: hash, createdAt: text, expiresAt: text,
  state: Type.Union([Type.Literal('pending'), Type.Literal('approved'), Type.Literal('applying'), Type.Literal('rolling-back')]),
  grantExpiresAt: Type.Union([text, Type.Null()]) }, strict);
export const taskPatchReviewPage = Type.Object({ items: Type.Array(taskPatchReviewItem, { maxItems: 50 }),
  nextCursor: Type.Union([text, Type.Null()]) }, strict);
const response = (description: string, schema: object) => ({ description, content: { 'application/json': { schema } } });
const error = (description: string) => response(description, Type.Object({ error: text }, strict));
const errors = { 400: error('Invalid request or target'), 401: error('Authentication required'), 403: error('Write permission denied'),
  404: error('Task or proposal not found'), 409: error('State or content changed'), 410: error('Proposal expired or closed'),
  500: error('Write or rollback failed'), 503: error('Native workspace unavailable') };
const project = [{ name: 'projectId', in: 'path', required: true, schema: text }];
const task = [...project, { name: 'taskId', in: 'path', required: true, schema: text }];
const proposal = [...project, { name: 'proposalId', in: 'path', required: true, schema: text }];
const base = '/v1/projects/{projectId}';
const body = (schema: object) => ({ required: true, content: { 'application/json': { schema } } });
export const workspacePatchOpenApiPaths = {
  [`${base}/tasks/{taskId}/patch-proposals`]: { parameters: task, get: { operationId: 'listTaskWorkspacePatchReviews',
    description: 'Lists outstanding proposals for this task in ascending creation order. Use nextCursor to continue. Content is available through the proposal review endpoint.',
    parameters: [{ name: 'cursor', in: 'query', required: false, schema: text }, { name: 'limit', in: 'query', required: false, schema: Type.Integer({ minimum: 1, maximum: 50 }) }],
    responses: { 200: response('Outstanding task proposals', taskPatchReviewPage), ...errors } } },
  [`${base}/tasks/{taskId}/approvals/workspace-write`]: { parameters: task,
    post: { operationId: 'grantTaskWorkspaceWrite', requestBody: body(workspaceWriteApprovalInput),
      description: 'Grants a five-minute write bound to an exact file and content hashes.',
      responses: { 201: response('Scoped write approval', workspaceWriteApprovalResponse), ...errors } },
    delete: { operationId: 'revokeTaskWorkspaceWrite', responses: { 200: response('Number of revoked approvals', workspaceWriteRevocationResponse), ...errors } } },
  [`${base}/patch-proposals/{proposalId}`]: { parameters: proposal, get: { operationId: 'getWorkspacePatchProposal',
    description: 'Returns content for pending or approved proposals, including expired proposals that can be rejected. In-progress mutations are listed in the inbox and require reconciliation.', responses: { 200: response('Patch for review', patchReviewResponse), ...errors } } },
  [`${base}/patch-proposals/{proposalId}/approve`]: { parameters: proposal, post: { operationId: 'approveWorkspacePatchProposal',
    responses: { 201: response('Scoped write approval', workspaceWriteApprovalResponse), ...errors } } },
  [`${base}/patch-proposals/{proposalId}/reject`]: { parameters: proposal, post: { operationId: 'rejectWorkspacePatchProposal',
    description: 'Rejects an unexecuted proposal and revokes matching write approvals. In-progress writes must be reconciled first.',
    responses: { 200: response('Rejected proposal', patchRejectResponse), ...errors } } },
  [`${base}/patch-proposals/{proposalId}/reconcile`]: { parameters: proposal, post: { operationId: 'reconcileWorkspacePatchProposal',
    description: 'Reconciles a settled or abandoned native mutation by reading the workspace. Never writes a file.',
    responses: { 200: response('Reconciled proposal state', patchRecoveryResponse), ...errors } } },
  [`${base}/patch-proposals/{proposalId}/apply`]: { parameters: proposal, post: { operationId: 'applyWorkspacePatchProposal',
    responses: { 200: response('Applied patch', patchApplyResponse), ...errors } } },
  [`${base}/patch-proposals/{proposalId}/rollback`]: { parameters: proposal, post: { operationId: 'rollbackWorkspacePatchProposal',
    responses: { 200: response('Restored original file', patchRollbackResponse), ...errors } } }
};
