import { Type } from 'typebox';
import { windowsUiaActionSchema } from './windows-uia.js';

const strict = { additionalProperties: false };
const text = Type.String();
const id = Type.String({ minLength: 36, maxLength: 36, pattern: '^[0-9a-fA-F-]{36}$' });
const count = Type.Integer({ minimum: 0 });
const bounds = Type.Object({ left: Type.Integer(), top: Type.Integer(), right: Type.Integer(), bottom: Type.Integer() }, strict);
const target = Type.Object({ id, processName: Type.String({ minLength: 1, maxLength: 96 }), title: Type.String({ maxLength: 160 }), foreground: Type.Boolean() }, strict);
const node = Type.Object({ depth: Type.Integer({ minimum: 0, maximum: 8 }), controlType: Type.Integer({ minimum: 0, maximum: 0xffff_ffff }),
  automationId: Type.String({ maxLength: 128 }), name: Type.String({ maxLength: 128 }), password: Type.Boolean(), focused: Type.Boolean(),
  toggleState: Type.Optional(Type.Union([Type.Literal(0), Type.Literal(1), Type.Literal(2)])), selected: Type.Optional(Type.Boolean()), bounds }, strict);
const tree = Type.Object({ nodes: Type.Array(node, { maxItems: 250 }), visited: Type.Integer({ minimum: 0, maximum: 250 }), truncated: Type.Boolean() }, strict);
const approval = Type.Object({ approvalId: id, expiresInSeconds: Type.Literal(20) }, strict);
const approvalRequest = Type.Object({ approvalId: id }, strict);
const revoked = Type.Object({ revoked: Type.Boolean() }, strict);
const stop = Type.Object({ stopped: Type.Literal(true), revokedApprovals: count, cancelledRequests: count, actionOutcomeUnknown: Type.Boolean() }, strict);
const actionResult = Type.Object({ kind: Type.Union([Type.Literal('set-value'), Type.Literal('invoke'), Type.Literal('toggle'), Type.Literal('select')]), performed: Type.Literal(true) }, strict);
const capture = Type.Object({ format: Type.Literal('png'), width: Type.Integer({ minimum: 1, maximum: 1024 }), height: Type.Integer({ minimum: 1, maximum: 768 }),
  dpi: Type.Integer({ minimum: 48, maximum: 768 }), data: Type.String({ minLength: 32, maxLength: 4_266_668, pattern: '^[A-Za-z0-9+/]+={0,2}$' }) }, strict);
const errorSchema = Type.Object({ error: text }, strict);
const response = (description: string, schema: object) => ({ description, content: { 'application/json': { schema } } });
const body = (schema: object) => ({ required: true, content: { 'application/json': { schema } } });
const error = (description: string) => response(description, errorSchema);
const errors = { 400: error('Invalid input'), 401: error('Authentication required'), 403: error('Approval denied or expired'),
  404: error('Project or target not found'), 409: error('Cancelled, changed target or uncertain action outcome'), 413: error('Request too large'),
  429: error('Native worker rate or concurrency limit reached'),
  501: error('Windows interaction unavailable'), 502: error('Native worker failed or returned invalid data'),
  503: error('Native worker unavailable'), 504: error('Native worker timed out') };
const param = (name: string, schema: object = text) => ({ name, in: 'path', required: true, schema });
const project = [param('projectId')];
const targetParams = [...project, param('targetId', id)];
const approvalParams = [...project, param('approvalId', id)];
const base = '/v1/projects/{projectId}/computer/windows';

export const windowsComputerOpenApiPaths = {
  [base]: { parameters: project, post: { operationId: 'listWindowsUiaTargets', description: 'Lists short-lived project-scoped window handles without exposing native process identity.',
    responses: { 200: response('Window targets', Type.Object({ windows: Type.Array(target, { maxItems: 100 }), truncated: Type.Boolean() }, strict)), ...errors } } },
  [`${base}/{targetId}/tree`]: { parameters: targetParams, post: { operationId: 'inspectWindowsUiaTarget',
    responses: { 200: response('Bounded accessibility tree without process identifiers', Type.Object({ tree }, strict)), ...errors } } },
  [`${base}/{targetId}/action-approvals`]: { parameters: targetParams, post: { operationId: 'approveWindowsUiaAction',
    description: 'Creates a short-lived, one-use grant for the specified action on this project target.',
    requestBody: body(Type.Object({ action: windowsUiaActionSchema })), responses: { 201: response('Action grant', approval), ...errors } } },
  [`${base}/action-approvals/{approvalId}`]: { parameters: approvalParams, delete: { operationId: 'revokeWindowsUiaAction',
    responses: { 200: response('Whether a grant was revoked', revoked), ...errors } } },
  [`${base}/actions`]: { parameters: project, post: { operationId: 'executeWindowsUiaAction', requestBody: body(Type.Object({ approvalId: id })),
    responses: { 200: response('Action performed', actionResult), ...errors } } },
  [`${base}/{targetId}/capture-approvals`]: { parameters: targetParams, post: { operationId: 'approveWindowsUiaCapture',
    description: 'Creates a short-lived, one-use screenshot grant for this project target.',
    requestBody: { ...body(Type.Object({}, strict)), required: false }, responses: { 201: response('Capture grant', approval), ...errors } } },
  [`${base}/capture-approvals/{approvalId}`]: { parameters: approvalParams, delete: { operationId: 'revokeWindowsUiaCapture',
    responses: { 200: response('Whether a grant was revoked', revoked), ...errors } } },
  [`${base}/captures`]: { parameters: project, post: { operationId: 'executeWindowsUiaCapture', requestBody: body(approvalRequest),
    responses: { 200: response('Validated base64 PNG capture', capture), ...errors } } },
  [`${base}/emergency-stop`]: { parameters: project, post: { operationId: 'stopWindowsUiaProject',
    description: 'Cancels active requests and revokes project grants. An already-dispatched action can have an unknown outcome.',
    requestBody: { ...body(Type.Object({}, strict)), required: false }, responses: { 200: response('Stop result', stop), ...errors } } }
};
