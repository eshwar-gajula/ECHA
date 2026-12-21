import { Hono } from 'hono';
import { Type } from 'typebox';
import { Value } from 'typebox/value';
import type { Store } from './storage.js';
import type { NativeWorkspaceAddon, NativeWorkspaceRoot } from './native-workspace.js';
import type { WorkspaceDirectoryIdentity } from './workspace-boundary.js';
import { verifyWorkspaceProposal } from './workspace-proposal-verification.js';

const hash = Type.String({ pattern: '^[a-f0-9]{64}$' });
const count = Type.Integer({ minimum: 0 });
const nullableLocation = Type.Union([Type.Integer({ minimum: 1 }), Type.Null()]);
export const workspaceProposalVerificationSchema = Type.Object({ proposalId: Type.String(), originalSha256: hash, updatedSha256: hash,
  sourceFingerprint: hash, filesChecked: count, baselineErrors: count, resultingErrors: count, introducedErrors: count,
  buildSucceeded: Type.Boolean(), diagnostics: Type.Array(Type.Object({ path: Type.Union([Type.String(), Type.Null()]),
    line: nullableLocation, column: nullableLocation, code: count }, { additionalProperties: false }), { maxItems: 200 }),
  mode: Type.Literal('bounded-typescript-overlay') }, { additionalProperties: false });

const response = (description: string, schema: object) => ({ description, content: { 'application/json': { schema } } });
const error = response('Request or workspace verification failed', Type.Object({ error: Type.String() }, { additionalProperties: false }));
export const workspaceProposalVerificationOpenApiPaths = {
  '/v1/projects/{projectId}/patch-proposals/{proposalId}/verify': {
    parameters: [{ name: 'projectId', in: 'path', required: true, schema: Type.String() },
      { name: 'proposalId', in: 'path', required: true, schema: Type.String() }],
    post: { operationId: 'verifyPendingWorkspaceProposal',
      description: 'Type-checks and compiles a pending proposal in a bounded in-memory source overlay. Does not apply changes, execute scripts or approve the proposal.',
      responses: { 200: response('Bounded compiler comparison', workspaceProposalVerificationSchema),
        400: error, 401: error, 404: error, 408: error, 409: error, 502: error, 503: error } }
  }
};

type OpenWorkspace = (projectId: string, taskId: string) => Promise<{ identity: WorkspaceDirectoryIdentity; capability: NativeWorkspaceRoot; addon: NativeWorkspaceAddon }>;

/** Mount behind the authenticated gateway. The proposal and workspace are
 * resolved server-side. A caller cannot supply source or execution options. */
export function createWorkspaceProposalVerificationApi(store: Store, openWorkspace: OpenWorkspace) {
  const app = new Hono();
  app.post('/v1/projects/:projectId/patch-proposals/:proposalId/verify', async c => {
    c.header('cache-control', 'private, no-store');
    if (new URL(c.req.url).search || (c.req.raw.body && (await c.req.arrayBuffer()).byteLength)) return c.json({ error: 'INVALID_WORKSPACE_REQUEST' }, 400);
    const projectId = c.req.param('projectId'), proposal = store.getPatchProposal(projectId, c.req.param('proposalId'));
    if (!proposal) return c.json({ error: 'PATCH_PROPOSAL_NOT_FOUND' }, 404);
    if (proposal.state !== 'pending' || Date.parse(proposal.expiresAt) <= Date.now()) return c.json({ error: 'PATCH_PROPOSAL_EXPIRED_OR_CLOSED' }, 409);
    const task = store.getTask(projectId, proposal.taskId);
    if (!task || !['running', 'verifying'].includes(task.state)) return c.json({ error: 'TASK_NOT_RUNNING' }, 409);
    try {
      const { identity, capability, addon } = await openWorkspace(projectId, proposal.taskId);
      try {
        const result = await verifyWorkspaceProposal(identity, capability, addon, proposal, c.req.raw.signal);
        const current = store.getPatchProposal(projectId, proposal.id);
        if (!current || current.state !== 'pending' || current.updatedSha256 !== proposal.updatedSha256 || Date.parse(current.expiresAt) <= Date.now()) {
          return c.json({ error: 'PATCH_PROPOSAL_EXPIRED_OR_CLOSED' }, 409);
        }
        return Value.Check(workspaceProposalVerificationSchema, result) ? c.json(result) : c.json({ error: 'PATCH_CONTRACT_INVALID' }, 502);
      } finally { capability.close?.(); }
    } catch (error) {
      const code = error instanceof Error ? error.message : '';
      if (['PATCH_PROPOSAL_EXPIRED_OR_CLOSED', 'PATCH_PRECONDITION_FAILED', 'WORKSPACE_VALIDATION_CHANGED', 'WORKSPACE_VALIDATION_INCOMPLETE',
        'TASK_WORKSPACE_IDENTITY_NOT_FOUND', 'WORKSPACE_ROOT_CHANGED'].includes(code)) return c.json({ error: code }, 409);
      if (code === 'INVALID_PATCH_PROPOSAL') return c.json({ error: code }, 400);
      if (c.req.raw.signal.aborted) return c.json({ error: 'REQUEST_CANCELLED' }, 408);
      return c.json({ error: 'WORKSPACE_VALIDATION_FAILED' }, 503);
    }
  });
  return app;
}
