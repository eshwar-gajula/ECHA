import { Type, type Static } from 'typebox';

const strict = { additionalProperties: false };
export const codexEngineStatusSchema = Type.Union([
  Type.Object({ available: Type.Literal(true) }, strict),
  Type.Object({ available: Type.Literal(false), reason: Type.Literal('CODEX_MCP_ISOLATION_UNVERIFIED') }, strict)
]);

export const codexAppServerStatusSchema = Type.Union([
  Type.Object({ available: Type.Literal(true), version: Type.Optional(Type.String({ minLength: 1, maxLength: 64, pattern: '^[\\w.+-]+$' })),
    transport: Type.Literal('stdio'), inferenceStarted: Type.Literal(false) }, strict),
  Type.Object({ available: Type.Literal(false), reason: Type.Union(['CODEX_NOT_FOUND', 'INITIALIZE_TIMEOUT', 'INITIALIZE_FAILED',
    'PROTOCOL_INVALID', 'CANCELLED'].map(reason => Type.Literal(reason))),
    transport: Type.Literal('stdio'), inferenceStarted: Type.Literal(false) }, strict)
]);

export type CodexEngineStatus = Static<typeof codexEngineStatusSchema>;
const response = (description: string, schema: object) => ({ description, content: { 'application/json': { schema } } });
const error = Type.Object({ error: Type.String() }, strict);
export const codexOpenApiPaths = {
  '/v1/system/codex-engine/status': { get: { operationId: 'getCodexEngineStatus',
    description: 'Reports whether the isolated Codex engineering engine is available.',
    responses: { 200: response('Codex engineering availability', codexEngineStatusSchema), 401: response('Authentication required', error),
      502: response('Invalid engine status', error) } } },
  '/v1/system/codex-app-server/probe': { post: { operationId: 'probeCodexAppServer',
    description: 'Initializes the local stdio protocol without creating a thread or starting inference.',
    responses: { 200: response('Bounded local initialization status', codexAppServerStatusSchema),
      401: response('Authentication required', error), 502: response('Invalid probe response', error) } } }
};
