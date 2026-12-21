import { Type } from 'typebox';

const strict = { additionalProperties: false };
const text = Type.String();
const error = Type.Object({ error: text, retryAt: Type.Optional(Type.Number()) }, strict);
const response = (description: string, schema: unknown) => ({ description, content: { 'application/json': { schema } } });
const failures = Object.fromEntries([400, 401, 403, 404, 409, 429, 503].map(status =>
  [status, response('Connector request failed', error)]));
const project = { name: 'projectId', in: 'path', required: true, schema: Type.String({ minLength: 1, maxLength: 128 }) };
const page = (maximum: number) => ({ name: 'page', in: 'query', required: false,
  schema: Type.Integer({ minimum: 1, maximum }), description: 'One-based bounded page number' });
const empty = { required: true, content: { 'application/json': { schema: Type.Object({}, strict) } } };
const privacy = Type.Union([Type.Literal('local-only'), Type.Literal('cloud-assisted')]);
const githubStatus = Type.Object({ configured: Type.Boolean(), connected: Type.Boolean(), privacy,
  login: Type.Optional(text), retryAt: Type.Optional(Type.Number()) }, strict);
const calendarStatus = Type.Object({ configured: Type.Boolean(), canRevokeGrant: Type.Boolean(), connected: Type.Boolean(), privacy,
  expiresAt: Type.Optional(Type.Number()), retryAt: Type.Optional(Type.Number()) }, strict);
const disconnected = Type.Object({ disconnected: Type.Boolean() }, strict);
const githubRepository = Type.Object({ id: Type.Integer({ minimum: 1 }), fullName: text, private: Type.Boolean(),
  archived: Type.Boolean(), defaultBranch: text, url: text, updatedAt: Type.Union([text, Type.Null()]) }, strict);
const githubPage = Type.Object({ repositories: Type.Array(githubRepository, { maxItems: 50 }), page: Type.Integer({ minimum: 1, maximum: 1000 }),
  nextPage: Type.Union([Type.Integer({ minimum: 2, maximum: 1000 }), Type.Null()]) }, strict);
const calendarEvent = Type.Object({ id: text, title: text, start: text, end: Type.Union([text, Type.Null()]), allDay: Type.Boolean() }, strict);
const calendarPage = Type.Object({ events: Type.Array(calendarEvent, { maxItems: 50 }), page: Type.Integer({ minimum: 1, maximum: 10 }),
  nextPage: Type.Union([Type.Integer({ minimum: 2, maximum: 10 }), Type.Null()]), truncated: Type.Boolean(),
  windowStart: text, windowEnd: text }, strict);

/** Read-only remote connectors; credentials are process scoped and never accepted in these requests. */
export const connectedAppOpenApiPaths = {
  '/v1/projects/{projectId}/connectors/github': { parameters: [project],
    get: { operationId: 'getGitHubConnectorStatus', responses: { 200: response('Project GitHub connection status', githubStatus), ...failures } },
    delete: { operationId: 'disconnectGitHubConnector', responses: { 200: response('Disconnected process-local GitHub session', disconnected), ...failures } } },
  '/v1/projects/{projectId}/connectors/github/connect': { parameters: [project], post: {
    operationId: 'connectGitHubConnector', description: 'Requires cloud-assisted project privacy and a configured process credential.',
    requestBody: empty, responses: { 200: response('Connected process-local GitHub session', githubStatus), ...failures } } },
  '/v1/projects/{projectId}/connectors/github/repositories': { parameters: [project, page(1000)], get: {
    operationId: 'listGitHubConnectorRepositories', responses: { 200: response('Read-only bounded repository page', githubPage), ...failures } } },
  '/v1/projects/{projectId}/connectors/google-calendar': { parameters: [project],
    get: { operationId: 'getGoogleCalendarConnectorStatus', responses: { 200: response('Project calendar connection status', calendarStatus), ...failures } },
    delete: { operationId: 'disconnectGoogleCalendarConnector', responses: { 200: response('Disconnected process-local calendar session', disconnected), ...failures } } },
  '/v1/projects/{projectId}/connectors/google-calendar/connect': { parameters: [project], post: {
    operationId: 'connectGoogleCalendarConnector', description: 'Requires cloud-assisted project privacy and a configured read-only Google grant.',
    requestBody: empty, responses: { 200: response('Connected process-local calendar session', calendarStatus), ...failures } } },
  '/v1/projects/{projectId}/connectors/google-calendar/revoke': { parameters: [project], post: {
    operationId: 'revokeGoogleCalendarGrant', description: 'Revokes the configured Google grant after explicit confirmation.',
    requestBody: { required: true, content: { 'application/json': { schema: Type.Object({ confirmGrantRevocation: Type.Literal(true) }, strict) } } },
    responses: { 200: response('Grant revoked', Type.Object({ revoked: Type.Boolean() }, strict)), ...failures } } },
  '/v1/projects/{projectId}/connectors/google-calendar/events': { parameters: [project, page(10)], get: {
    operationId: 'listGoogleCalendarConnectorEvents', responses: { 200: response('Read-only bounded event page', calendarPage), ...failures } } }
};
