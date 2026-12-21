import { Type } from 'typebox';

const strict = { additionalProperties: false };
const lane = Type.Object({ active: Type.Integer({ minimum: 0, maximum: 16 }),
  queued: Type.Integer({ minimum: 0, maximum: 1024 }), limit: Type.Integer({ minimum: 1, maximum: 16 }) }, strict);
export const inferenceAdmissionStatusSchema = Type.Object({ local: lane, 'cloud-gateway': lane }, strict);
export const browserRuntimeStatusSchema = Type.Object({
  available: Type.Boolean(), accessScope: Type.Literal('one-task-at-a-time'),
  networkScope: Type.Literal('loopback-only'), sessionLifetime: Type.Literal('task')
}, strict);
export const windowsUiaRuntimeStatusSchema = Type.Union([
  Type.Object({ available: Type.Literal(true), actionApprovalRequired: Type.Literal(true), interactiveSessionRequired: Type.Literal(true) }, strict),
  Type.Object({ available: Type.Literal(false), reason: Type.Union([Type.Literal('WINDOWS_UIA_UNAVAILABLE'), Type.Literal('WINDOWS_UIA_UNSUPPORTED')]),
    actionApprovalRequired: Type.Literal(true), interactiveSessionRequired: Type.Literal(true) }, strict)
]);
const response = (description: string, schema: object) => ({ description, content: { 'application/json': { schema } } });
const error = Type.Object({ error: Type.String() }, strict);
export const systemRuntimeOpenApiPaths = {
  '/v1/system/inference-admission': { get: { operationId: 'getInferenceAdmissionStatus',
    description: 'Process-local inference queue counts and configured limits. Contains no model or request data.',
    responses: { 200: response('Current inference admission counts', inferenceAdmissionStatusSchema),
      401: response('Authentication required', error), 503: response('Inference registry unavailable', error) } } },
  '/v1/system/browser/status': { get: { operationId: 'getLocalBrowserStatus',
    description: 'Reports local browser availability and the task-scoped loopback access boundary.',
    responses: { 200: response('Local browser availability and enforced access boundaries', browserRuntimeStatusSchema),
      401: response('Authentication required', error), 502: response('Invalid runtime status', error) } } },
  '/v1/system/windows-uia/status': { get: { operationId: 'getWindowsUiaStatus',
    description: 'Reports Windows UI Automation availability and the interactive approval boundary.',
    responses: { 200: response('Native availability and approval requirements', windowsUiaRuntimeStatusSchema),
      401: response('Authentication required', error), 502: response('Invalid runtime status', error) } } }
};
