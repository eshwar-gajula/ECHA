import { Type } from 'typebox';
import { Value } from 'typebox/value';

const strict = { additionalProperties: false };
const text = Type.String();
export const projectEventCursorSchema = Type.String({ pattern: '^(0|[1-9][0-9]*)$', maxLength: 16 });
export const projectEventSchema = Type.Object({ version: Type.Literal(1), id: text, sequence: Type.Integer({ minimum: 1, maximum: Number.MAX_SAFE_INTEGER }),
  scopeId: text, correlationId: text, type: text, payload: Type.Unknown(), createdAt: text }, strict);
export const projectEventListSchema = Type.Object({ events: Type.Array(projectEventSchema, { maxItems: 100 }) }, strict);
export const projectEventHistorySchema = Type.Object({ events: Type.Array(projectEventSchema, { maxItems: 100 }),
  hasMore: Type.Boolean(), nextCursor: Type.Union([Type.Integer({ minimum: 1, maximum: Number.MAX_SAFE_INTEGER }), Type.Null()]) }, strict);

/** Parse canonical decimal cursors with the same bounds used by SQLite-backed event queries. */
export function parseProjectEventCursor(raw: string): number | undefined {
  const value = Number(raw);
  return Value.Check(projectEventCursorSchema, raw) && Number.isSafeInteger(value) ? value : undefined;
}

/** Limit and cursor parameters must occur once. Preserve the gateway's existing defaults. */
export function parseProjectEventPageQuery(query: URLSearchParams, history: boolean):
  { limit: number; beforeSequence?: number } | { error: 'INVALID_LIMIT' | 'INVALID_CURSOR' } {
  const limits = query.getAll('limit'), rawLimit = limits[0] ?? '50';
  if (limits.length > 1 || !/^(?:[1-9]|[1-9][0-9]|100)$/u.test(rawLimit)) return { error: 'INVALID_LIMIT' };
  const cursors = history ? query.getAll('beforeSequence') : [];
  const beforeSequence = cursors.length ? parseProjectEventCursor(cursors[0]!) : undefined;
  if (cursors.length > 1 || (cursors.length && (beforeSequence === undefined || beforeSequence < 1))) return { error: 'INVALID_CURSOR' };
  return { limit: Number(rawLimit), ...(beforeSequence === undefined ? {} : { beforeSequence }) };
}

const error = (description: string) => ({ description, content: { 'application/json': { schema: Type.Object({ error: text }, strict) } } });
const response = (description: string, schema: object) => ({ description, content: { 'application/json': { schema } } });
const errors = { 400: error('Invalid cursor or limit'), 401: error('Authentication required'), 404: error('Project not found') };
const parameters = [{ name: 'projectId', in: 'path', required: true, schema: text }];
const cursor = { name: 'after', in: 'query', required: false, schema: projectEventCursorSchema };
// Query values arrive as canonical decimal strings, including the limit.
const limit = { name: 'limit', in: 'query', required: false, schema: Type.String({ pattern: '^(?:[1-9]|[1-9][0-9]|100)$', default: '50' }) };
const before = { name: 'beforeSequence', in: 'query', required: false, schema: Type.String({ pattern: '^[1-9][0-9]*$', maxLength: 16 }),
  description: 'Exclusive positive safe-integer sequence.' };
const base = '/v1/projects/{projectId}/events';
/** Spread after any legacy event path definitions when publishing the gateway document. */
export const projectEventOpenApiPaths = {
  [base]: { parameters, get: { operationId: 'listProjectEvents', parameters: [cursor],
    responses: { 200: response('Events after the cursor in ascending sequence order, up to 100', projectEventListSchema), ...errors } } },
  [`${base}/recent`]: { parameters, get: { operationId: 'listRecentProjectEvents', parameters: [limit],
    responses: { 200: response('Newest events in ascending sequence order', projectEventListSchema), ...errors } } },
  [`${base}/history`]: { parameters, get: { operationId: 'listProjectEventHistory', parameters: [limit, before],
    description: 'Chronological page strictly older than beforeSequence. nextCursor is the oldest returned sequence when hasMore is true.',
    responses: { 200: response('Project event history page', projectEventHistorySchema), ...errors } } },
  [`${base}/stream`]: { parameters, get: { operationId: 'streamProjectEvents', parameters: [cursor,
    { name: 'Last-Event-ID', in: 'header', required: false, schema: projectEventCursorSchema }],
    description: 'The query cursor takes precedence over Last-Event-ID. Event frames contain a project event envelope and its sequence as SSE id. Heartbeats have no id.',
    responses: { 200: { description: 'Project event stream', content: { 'text/event-stream': { schema: text } } }, ...errors,
      429: error('Concurrent event stream limit reached'), 503: error('Event streams are shutting down') } } }
};
