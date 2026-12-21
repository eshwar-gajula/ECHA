import { Type } from 'typebox';

const strict = { additionalProperties: false };
const text = Type.String();
const nullableText = Type.Union([text, Type.Null()]);
const nullableCount = Type.Union([Type.Integer({ minimum: 0 }), Type.Null()]);
const capability = Type.Union(['chat', 'tools', 'vision', 'audio', 'embedding', 'structured-output', 'reasoning-effort'].map(value => Type.Literal(value)));
const effort = Type.Union(['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'].map(value => Type.Literal(value)));
const kind = Type.Union([Type.Literal('local'), Type.Literal('cloud-gateway')]);
const source = Type.Union(['operator-declared', 'provider-reported', 'unknown'].map(value => Type.Literal(value)));
const model = Type.Object({ id: Type.String({ minLength: 1, maxLength: 256 }), providerId: text, kind,
  capabilities: Type.Optional(Type.Array(capability)), reasoningEfforts: Type.Optional(Type.Array(effort)),
  structuredToolFallback: Type.Optional(Type.Boolean()), capabilitySource: Type.Optional(source) }, strict);
const health = Type.Object({ checkedAt: text, lastSuccessfulAt: nullableText,
  failure: Type.Union([Type.Literal('authentication-required'), Type.Literal('discovery-unavailable'), Type.Null()]),
  historyAvailable: Type.Boolean(), lastSuccessfulModelCount: nullableCount, removedModelCount: nullableCount }, strict);
const probe = Type.Object({ providerId: text, status: Type.Union(['available', 'auth-required', 'unavailable'].map(value => Type.Literal(value))),
  models: Type.Array(model), health: Type.Optional(health) }, strict);
export const modelCatalogResponseSchema = Type.Object({ providers: Type.Array(probe) }, strict);
const capabilityCheck = Type.Object({ outcome: Type.Union(['passed', 'invalid-result', 'authentication-required', 'unavailable', 'timeout']
  .map(value => Type.Literal(value))), elapsedMs: Type.Integer({ minimum: 0, maximum: 300000 }) }, strict);
export const modelCapabilityReportSchema = Type.Object({ checkedAt: text, checks: Type.Object({ chat: capabilityCheck,
  stream: capabilityCheck, 'structured-output': capabilityCheck, tools: capabilityCheck }, strict) }, strict);
export const modelCapabilityResponseSchema = Type.Object({ report: Type.Union([modelCapabilityReportSchema, Type.Null()]) }, strict);
const privacy = Type.Union([Type.Literal('local-only'), Type.Literal('cloud-assisted')]);
const providerId = Type.String({ minLength: 1, maxLength: 128 });
const modelId = Type.String({ minLength: 1, maxLength: 256 });
export const modelCapabilityRequestSchema = Type.Object({ privacy, providerId, modelId, consent: Type.Literal(true) }, strict);
export const modelRoutingResponseSchema = Type.Object({ observations: Type.Array(Type.Object({
  providerId: text, modelId: text, workload: text, count: Type.Integer({ minimum: 1, maximum: 1000 }),
  elapsedMs: Type.Integer({ minimum: 1, maximum: 300000 }), failureRate: Type.Number({ minimum: 0, maximum: 1 }),
  ageMs: Type.Integer({ minimum: 0, maximum: 900000 })
}, strict), { maxItems: 256 }) }, strict);
export const visionCatalogResponseSchema = Type.Object({ models: Type.Array(Type.Object({ id: Type.String({ minLength: 1, maxLength: 256 }),
  providerId: text, kind: Type.Literal('local'), capabilities: Type.Tuple([Type.Literal('vision')]),
  capabilitySource: Type.Literal('ollama-api-show'), verifiedAt: text }, strict)) }, strict);
const error = (description: string) => ({ description, content: { 'application/json': { schema: Type.Object({ error: text }, strict) } } });
const response = (description: string, schema: object) => ({ description, content: { 'application/json': { schema } } });
export const modelOpenApiPaths = {
  '/v1/models/capability-check': {
    get: { operationId: 'getModelCapabilityCheck', description: 'Reads the last explicit capability check for an exact route and privacy scope.',
      parameters: [{ name: 'privacy', in: 'query', schema: privacy, required: false },
        { name: 'providerId', in: 'query', schema: providerId, required: true }, { name: 'modelId', in: 'query', schema: modelId, required: true }],
      responses: { 200: response('Last result or null', modelCapabilityResponseSchema), 400: error('Invalid route'), 401: error('Authentication required') } },
    post: { operationId: 'verifyModelCapabilities', description: 'Runs synthetic inference requests for one configured model after explicit consent.',
      requestBody: { required: true, content: { 'application/json': { schema: modelCapabilityRequestSchema } } },
      responses: { 200: response('Results of live capability checks', modelCapabilityResponseSchema), 400: error('Invalid request'),
        401: error('Authentication required'), 403: error('Model unavailable or forbidden'), 429: error('Probe already running'),
        502: error('Probe failed'), 503: error('Model registry not configured') } }
  },
  '/v1/models/routing-observations': { get: { operationId: 'getModelRoutingObservations',
    description: 'Returns recent process-local aggregate routing measurements for the selected privacy scope.',
    parameters: [{ name: 'privacy', in: 'query', schema: Type.Union([Type.Literal('local-only'), Type.Literal('cloud-assisted')]), required: false }],
    responses: { 200: response('Recent routing measurements', modelRoutingResponseSchema), 400: error('Invalid privacy'), 401: error('Authentication required') } } },
  '/v1/models': { get: { operationId: 'discoverModels', description: 'Defaults to loopback providers. Cloud catalog discovery requires explicit cloud-assisted privacy.',
    parameters: [
      { name: 'privacy', in: 'query', schema: Type.Union([Type.Literal('local-only'), Type.Literal('cloud-assisted')]), required: false },
      { name: 'refresh', in: 'query', schema: Type.Union([Type.Literal('true'), Type.Literal('false')]), required: false }
    ], responses: { 200: response('Live or cached provider catalog and optional health history', modelCatalogResponseSchema),
      400: error('Invalid privacy or refresh'), 401: error('Authentication required'), 502: error('Invalid catalog response') } } },
  '/v1/vision/models': { get: { operationId: 'discoverLocalVisionModels', description: 'Returns only local Ollama models with a verified vision capability.',
    responses: { 200: response('Verified local vision models', visionCatalogResponseSchema),
      401: error('Authentication required'), 502: error('Invalid catalog response'), 503: error('Model registry not configured') } } }
};
