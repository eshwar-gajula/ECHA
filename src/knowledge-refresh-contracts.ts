import { Type } from 'typebox';
const strict = { additionalProperties: false };
const generation = Type.String({ minLength: 1, maxLength: 128 });
export const knowledgeRefreshEnableSchema = Type.Object({ expectedGeneration: generation, consent: Type.Literal(true) }, strict);
export const knowledgeRefreshStatusSchema = Type.Object({ enabled: Type.Boolean(),
  approvedAt: Type.Union([Type.String(), Type.Null()]), generation: Type.Union([generation, Type.Null()]),
  lastSuccessfulScan: Type.Union([Type.String(), Type.Null()]), nextAttempt: Type.Union([Type.String(), Type.Null()]),
  state: Type.Union(['disabled', 'pending', 'ready', 'retrying'].map(value => Type.Literal(value))) }, strict);
const response = (description: string, schema: object) => ({ description, content: { 'application/json': { schema } } });
const error = (description: string) => response(description, Type.Object({ error: Type.String() }, strict));
const errors = { 400: error('Invalid approval'), 401: error('Authentication required'), 403: error('Workspace outside allowed boundary'),
  404: error('Project not found'), 409: error('Index or root changed') };
export const knowledgeRefreshOpenApiPaths = {
  '/v1/projects/{projectId}/knowledge/refresh': {
    parameters: [{ name: 'projectId', in: 'path', required: true, schema: Type.String() }],
    get: { operationId: 'getKnowledgeRefresh', responses: { 200: response('Local refresh status', knowledgeRefreshStatusSchema), ...errors } },
    post: { operationId: 'enableKnowledgeRefresh', description: 'Explicitly approve local background indexing of the current root identity.',
      requestBody: { required: true, content: { 'application/json': { schema: knowledgeRefreshEnableSchema } } },
      responses: { 200: response('Approved refresh', knowledgeRefreshStatusSchema), ...errors } },
    delete: { operationId: 'disableKnowledgeRefresh', responses: { 200: response('Disabled refresh', knowledgeRefreshStatusSchema), ...errors } }
  }
};
