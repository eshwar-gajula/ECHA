import { Type } from 'typebox';

const strict = { additionalProperties: false };
const nullableText = Type.Union([Type.String(), Type.Null()]);
const errorCode = Type.String({ minLength: 1, maxLength: 80, pattern: '^[A-Z0-9][A-Z0-9._-]*$' });
export const backgroundDaemonStatusSchema = Type.Object({
  enabled: Type.Boolean(), running: Type.Boolean(), activeTaskId: nullableText, activeProjectId: nullableText,
  lastHeartbeatAt: nullableText, errorCode: Type.Union([errorCode, Type.Null()]), authorizedQueuedTasks: Type.Integer({ minimum: 0 })
}, strict);
export const backgroundDaemonUpdateSchema = Type.Object({ enabled: Type.Boolean() }, strict);
export const backgroundDaemonUnavailableSchema = Type.Union([
  Type.Object({ error: Type.String() }, strict),
  Type.Object({ error: Type.String(), status: backgroundDaemonStatusSchema }, strict)
]);
const error = Type.Object({ error: Type.String() }, strict);
const response = (description: string, schema: object) => ({ description, content: { 'application/json': { schema } } });
export const daemonRuntimeOpenApiPaths = {
  '/v1/system/background-daemon': {
    get: { operationId: 'getBackgroundDaemonStatus', description: 'Returns the opt-in local personal-agent daemon status and authorized queued-work count.',
      responses: { 200: response('Background daemon status', backgroundDaemonStatusSchema), 401: response('Authentication required', error),
        502: response('Invalid daemon status', error) } },
    put: { operationId: 'setBackgroundDaemonEnabled', description: 'Explicitly opts the local personal-agent daemon in or out. Enabling requires an installed worker launcher.',
      requestBody: { required: true, content: { 'application/json': { schema: backgroundDaemonUpdateSchema } } },
      responses: { 200: response('Updated background daemon setting and status', backgroundDaemonStatusSchema),
        400: response('Invalid setting', error), 401: response('Authentication required', error),
        413: response('Request too large', error), 502: response('Invalid daemon status', error),
        503: response('Worker is unavailable or failed to start', backgroundDaemonUnavailableSchema) } }
  }
};
