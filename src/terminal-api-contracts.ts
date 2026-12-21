import { Type } from 'typebox';
import { terminalObjectInputSchema } from './terminal-object-input.js';

const error = Type.Object({ error: Type.String() }, { additionalProperties: false });
const project = { name: 'projectId', in: 'path', required: true, schema: Type.String({ minLength: 1 }) };
const sessionId = { name: 'sessionId', in: 'path', required: true, schema: Type.String({ minLength: 1 }) };
const json = (schema: unknown) => ({ required: true, content: { 'application/json': { schema } } });
const reply = (description: string, schema: unknown) => ({ description, content: { 'application/json': { schema } } });
const failures = (...statuses: number[]) => Object.fromEntries(statuses.map(status => [status, reply('Request denied or unavailable', error)]));

const state = Type.Union(['starting', 'running', 'exited', 'interrupted', 'failed'].map(value => Type.Literal(value)));
const nullableText = Type.Union([Type.String(), Type.Null()]);
const nullableExit = Type.Union([Type.Integer(), Type.Null()]);
const event = Type.Object({ sequence: Type.Integer({ minimum: 1 }), stream: Type.Union([Type.Literal('stdout'), Type.Literal('stderr'), Type.Literal('state')]),
  text: Type.String(), at: Type.String({ format: 'date-time' }) }, { additionalProperties: false });
const base = { id: Type.String(), command: Type.String(), cwd: Type.String(), state, exitCode: nullableExit, signal: nullableText,
  outputTruncated: Type.Boolean() };
export const terminalSessionSummarySchema = Type.Object({ ...base, projectId: Type.String(), createdAt: Type.String({ format: 'date-time' }),
  updatedAt: Type.String({ format: 'date-time' }), eventCount: Type.Integer({ minimum: 0 }) }, { additionalProperties: false });
export const terminalSessionDetailSchema = Type.Object({ ...base, events: Type.Array(event),
  transport: Type.Optional(Type.Union([Type.Literal('conpty'), Type.Literal('pipes')])) }, { additionalProperties: false });
export const terminalRunRequestSchema = Type.Object({ command: Type.Union(['git-status', 'git-diff-stat', 'node-version', 'git-log'].map(value => Type.Literal(value))),
  cwd: Type.Optional(Type.String({ maxLength: 1000 })), approvalId: Type.Optional(Type.String()) }, { additionalProperties: false });
export const terminalRunResponseSchema = Type.Object({ exitCode: nullableExit, signal: nullableText, stdout: Type.String(), stderr: Type.String(),
  durationMs: Type.Number({ minimum: 0 }), timedOut: Type.Boolean(),
  cancelled: Type.Boolean(), outputTruncated: Type.Boolean(), terminationUncertain: Type.Boolean(),
  outcome: Type.Union(['uncertain', 'cancelled', 'timed-out', 'output-capped', 'succeeded', 'failed'].map(value => Type.Literal(value))) },
{ additionalProperties: false });

export const terminalOpenApiPaths = {
  '/v1/projects/{projectId}/terminal/sessions': {
    parameters: [project],
    get: { operationId: 'listProjectTerminalSessions', parameters: [{ name: 'limit', in: 'query', required: false,
      schema: Type.Integer({ minimum: 1, maximum: 50, default: 20 }) }], responses: { 200: reply('Project terminal session history',
      Type.Object({ sessions: Type.Array(terminalSessionSummarySchema) }, { additionalProperties: false })), ...failures(400, 401, 404) } },
    post: { operationId: 'startProjectTerminalSession', requestBody: json(Type.Object({ command: Type.Literal('git-object-check') })),
      responses: { 201: reply('Started terminal session', terminalSessionDetailSchema), ...failures(400, 401, 403, 404, 429, 502, 503) } }
  },
  '/v1/projects/{projectId}/terminal/sessions/{sessionId}': {
    parameters: [project, sessionId], get: { operationId: 'getProjectTerminalSession', parameters: [{ name: 'after', in: 'query', required: false,
      schema: Type.Integer({ minimum: 0, default: 0 }) }], responses: { 200: reply('Session detail and bounded events', terminalSessionDetailSchema),
      ...failures(400, 401, 404) } }
  },
  '/v1/projects/{projectId}/terminal/sessions/{sessionId}/input': {
    parameters: [project, sessionId], post: { operationId: 'writeProjectTerminalObjectId', requestBody: json(terminalObjectInputSchema),
      responses: { 200: reply('Input accepted', Type.Object({ accepted: Type.Literal(true) })), ...failures(400, 401, 403, 404, 409) } }
  },
  '/v1/projects/{projectId}/terminal/sessions/{sessionId}/resize': {
    parameters: [project, sessionId], post: { operationId: 'resizeProjectTerminalSession', requestBody: json(Type.Object({
      cols: Type.Integer({ minimum: 2, maximum: 500 }), rows: Type.Integer({ minimum: 2, maximum: 200 }) }, { additionalProperties: false })),
      responses: { 200: reply('Resize accepted', Type.Object({ resized: Type.Literal(true) })), ...failures(400, 401, 403, 404, 409) } }
  },
  '/v1/projects/{projectId}/terminal/sessions/{sessionId}/stop': {
    parameters: [project, sessionId], post: { operationId: 'stopProjectTerminalSession', responses: {
      200: reply('Stop requested', Type.Object({ stopped: Type.Literal(true) })), ...failures(401, 404, 409) } }
  },
  '/v1/projects/{projectId}/terminal/approvals': {
    parameters: [project], post: { operationId: 'approveProjectGitLog', requestBody: json(Type.Object({ command: Type.Literal('git-log'),
      cwd: Type.Optional(Type.String({ maxLength: 1000 })) }, { additionalProperties: false })), responses: {
      201: reply('One-use Git log approval', Type.Object({ id: Type.String(), command: Type.Literal('git-log'), cwd: Type.String(),
        expiresAt: Type.String({ format: 'date-time' }) })), ...failures(400, 401, 403, 404) } }
  },
  '/v1/projects/{projectId}/terminal/run': {
    parameters: [project], post: { operationId: 'runBoundedProjectTerminalCommand', requestBody: json(terminalRunRequestSchema), responses: {
      200: reply('Bounded command outcome', terminalRunResponseSchema), ...failures(400, 401, 403, 404, 502, 503) } }
  }
} as const;
