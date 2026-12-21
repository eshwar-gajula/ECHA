import { Type } from 'typebox';
import { Value } from 'typebox/value';
import { selectIsolatedNodeTests } from './workspace-isolated-tests.js';

const strict = { additionalProperties: false };
const text = Type.String();
const hash = Type.String({ pattern: '^[a-f0-9]{64}$' });
const count = Type.Integer({ minimum: 0 });
const nullableLine = Type.Union([Type.Integer({ minimum: 1 }), Type.Null()]);
const testPath = Type.String({ minLength: 1, maxLength: 240, pattern: '^[a-zA-Z0-9_. /-]+\\.([tT][eE][sS][tT]|[sS][pP][eE][cC])\\.([jJ][sS]|[mMcC][jJ][sS]|[tT][sS][xX]?|[mMcC][tT][sS])$' });
export const workspaceTestQuerySchema = Type.Object({ environment: Type.Optional(Type.Literal('container')),
  path: Type.Optional(Type.Array(testPath, { minItems: 1, maxItems: 16, uniqueItems: true })) }, strict);

/** Parse repeated query values without losing duplicates or accepting unknown keys. */
export function parseWorkspaceTestQuery(query: URLSearchParams): { paths?: string[] } {
  const keys = [...query.keys()];
  const environments = query.getAll('environment'), paths = query.getAll('path');
  if (keys.some(key => key !== 'environment' && key !== 'path') || environments.length > 1 || paths.length > 16 ||
      !Value.Check(workspaceTestQuerySchema, { ...(environments.length ? { environment: environments[0] } : {}), ...(paths.length ? { path: paths } : {}) })) {
    throw new Error('INVALID_WORKSPACE_REQUEST');
  }
  if (!paths.length) return {};
  // Share exact path syntax and duplicate checks with the isolated runner.
  selectIsolatedNodeTests(Object.fromEntries(paths.map(path => [path, ''])), paths);
  return { paths };
}

const diagnostic = Type.Object({ path: Type.Union([text, Type.Null()]), line: nullableLine, column: nullableLine,
  code: count, message: Type.String({ maxLength: 500 }), severity: Type.Union([Type.Literal('error'), Type.Literal('warning'), Type.Literal('other')]) }, strict);
const validation = { diagnostics: Type.Array(diagnostic, { maxItems: 200 }), filesChecked: count, sourceFingerprint: hash,
  truncated: Type.Boolean(), durationMs: count, mode: Type.Literal('bounded-typescript') };
export const workspaceValidateResponseSchema = Type.Object(validation, strict);
export const workspaceBuildResponseSchema = Type.Object({ ...validation, build: Type.Object({ success: Type.Boolean(),
  truncated: Type.Boolean(), outputs: Type.Array(Type.Object({ path: text, bytes: count, sha256: hash }, strict), { maxItems: 256 }) }, strict) }, strict);
export const workspaceTestResponseSchema = Type.Object({ exitCode: Type.Union([Type.Integer(), Type.Null()]), timedOut: Type.Boolean(),
  files: count, tests: count, sourceFingerprint: hash, snapshotFingerprint: hash, preparationFingerprint: hash,
  compilerVersion: Type.String({ minLength: 1, maxLength: 40 }), scope: Type.Union([Type.Literal('all'), Type.Literal('selected')]),
  selectedPaths: Type.Array(testPath, { maxItems: 16 }), complete: Type.Boolean(), truncated: Type.Boolean(),
  output: Type.String({ maxLength: 16000 }), durationMs: count }, strict);

const error = (description: string) => ({ description, content: { 'application/json': { schema: Type.Object({ error: text }, strict) } } });
const response = (description: string, schema: object) => ({ description, content: { 'application/json': { schema } } });
const errors = { 400: error('Invalid workspace request'), 401: error('Authentication required'), 403: error('Workspace access denied'),
  404: error('Task or selected test not found'), 408: error('Request cancelled'), 409: error('Workspace state conflict'),
  502: error('Invalid workspace execution result'), 503: error('Workspace runner unavailable, busy or timed out') };
const parameters = [{ name: 'projectId', in: 'path', required: true, schema: text }, { name: 'taskId', in: 'path', required: true, schema: text }];
const base = '/v1/projects/{projectId}/tasks/{taskId}/workspace';
/** Replace the corresponding legacy inline paths when publishing the OpenAPI document. */
export const workspaceExecutionOpenApiPaths = {
  [`${base}/lint`]: { parameters, post: { operationId: 'lintTaskWorkspaceSources',
    description: 'Run fixed bounded TypeScript syntax rules without executing project code or configuration. No request body or query is accepted.',
    responses: { 200: response('Bounded lint diagnostics and source fingerprint', workspaceValidateResponseSchema), ...errors } } },
  [`${base}/validate`]: { parameters, post: { operationId: 'validateTaskWorkspaceSources',
    description: 'Checks bounded safe TypeScript sources with fixed compiler settings. No request body or query is accepted.',
    responses: { 200: response('Bounded TypeScript diagnostics and source fingerprint', workspaceValidateResponseSchema), ...errors } } },
  [`${base}/build`]: { parameters, post: { operationId: 'buildTaskWorkspaceSources',
    description: 'Checks and emits bounded TypeScript to memory, returning output hashes. No request body or query is accepted.',
    responses: { 200: response('Bounded TypeScript build and diagnostics', workspaceBuildResponseSchema), ...errors } } },
  [`${base}/test`]: { parameters, post: { operationId: 'runTaskIsolatedNodeTests',
    description: 'Runs all discovered Node tests or up to 16 exact selected paths in the pinned isolated container. Selected runs cannot count as complete verification. No request body is accepted.',
    parameters: [{ name: 'environment', in: 'query', required: false, schema: Type.Literal('container') },
      { name: 'path', in: 'query', required: false, style: 'form', explode: true, schema: Type.Array(testPath, { minItems: 1, maxItems: 16, uniqueItems: true }) }],
    responses: { 200: response('Isolated Node test result with scope and fingerprints', workspaceTestResponseSchema), ...errors } } }
};
