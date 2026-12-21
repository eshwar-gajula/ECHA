import { Type } from 'typebox';

const strict = { additionalProperties: false };
const text = Type.String();
const nullableText = Type.Union([text, Type.Null()]);
const hash = Type.String({ pattern: '^[a-f0-9]{64}$' });
const path = Type.String({ minLength: 1, maxLength: 1000 });
const nonnegative = Type.Integer({ minimum: 0 });
const envId = Type.Union(['local-workspace', 'isolated-process', 'restricted-filesystem', 'container', 'remote-worker', 'virtual-machine', 'browser-session'].map(value => Type.Literal(value)));
const operation = Type.Union(['workspace-read', 'node-tests', 'text-summary', 'numeric-stats', 'browser-read'].map(value => Type.Literal(value)));
export const workspaceContextSchema = Type.Object({ workspace: text, location: Type.Literal('local'),
  git: Type.Object({ available: Type.Boolean(), branch: nullableText, commit: nullableText }, strict),
  execution: Type.Object({ location: Type.Literal('local'), host: text, os: text, release: text, architecture: text,
    logicalParallelism: nonnegative, memoryTotalBytes: nonnegative, memoryFreeBytes: nonnegative, workingDirectory: text,
    permissions: Type.Object({ workspaceRead: Type.Literal(true), fileChanges: Type.Literal('review-required'), terminal: Type.Literal('explicit-approval') }, strict) }, strict) }, strict);
export const workspaceEnvironmentsSchema = Type.Object({ environments: Type.Array(Type.Object({ id: envId, available: Type.Boolean(),
  operations: Type.Array(operation), reason: text }, strict), { maxItems: 7 }) }, strict);
export const workspaceEvidenceSchema = Type.Object({ entries: Type.Array(Type.Object({ id: text, taskId: text,
  kind: Type.Union([Type.Literal('check'), Type.Literal('lint'), Type.Literal('build'), Type.Literal('test')]), sourceFingerprint: hash,
  snapshotFingerprint: Type.Optional(hash), preparationFingerprint: Type.Optional(hash), compilerVersion: Type.Optional(Type.String({ minLength: 1, maxLength: 40 })),
  success: Type.Boolean(), complete: Type.Boolean(), files: nonnegative,
  resultFingerprint: hash, durationMs: nonnegative, createdAt: text, current: Type.Boolean() }, strict), { maxItems: 30 }) }, strict);
export const workspaceGitDiffSchema = Type.Object({ path, original: Type.String({ maxLength: 65_536 }),
  modified: Type.String({ maxLength: 65_536 }), originalSha256: Type.Union([hash, Type.Null()]), modifiedSha256: Type.Union([hash, Type.Null()]), tracked: Type.Boolean() }, strict);
export const workspacePreviewSchema = Type.Object({ url: Type.String({ pattern: '^/sandbox-apps/[A-Za-z0-9_-]{43}$' }), expiresAt: text }, strict);
export const workspaceCheckpointsSchema = Type.Object({ checkpoints: Type.Array(Type.Object({ id: text, path,
  operation: Type.Union([Type.Literal('replace'), Type.Literal('create')]),
  originalSha256: hash, updatedSha256: hash, createdAt: text }, strict), { maxItems: 30 }) }, strict);
const reviewRule = Type.Union(['dynamic-code', 'unsafe-html', 'tls-verification-disabled', 'shell-execution',
  'local-missing-export', 'unresolved-relative-module', 'type-only-import-required', 'type-only-value-use', 'syntax-error', 'local-type-mismatch', 'incomplete-return-path', 'unreachable-code', 'switch-fallthrough', 'nullable-access'].map(value => Type.Literal(value)));
export const independentWorkspaceReviewSchema = Type.Object({ sourceFingerprint: hash, testSnapshotFingerprint: hash, reviewFingerprint: hash,
  filesReviewed: nonnegative, filesAvailable: nonnegative, truncated: Type.Boolean(),
  findings: Type.Array(Type.Object({ path, line: Type.Integer({ minimum: 1 }), rule: reviewRule,
    severity: Type.Union([Type.Literal('high'), Type.Literal('review')]) }, strict), { maxItems: 100 }),
  evidence: Type.Array(Type.Object({ id: text, kind: Type.Union([Type.Literal('check'), Type.Literal('lint'), Type.Literal('build'), Type.Literal('test')]),
    success: Type.Boolean(), complete: Type.Boolean(), current: Type.Boolean() }, strict), { maxItems: 100 }), limitation: text }, strict);
const proposal = Type.Object({ id: text, originalSha256: hash, updatedSha256: hash }, strict);
const err = Type.Object({ error: text }, strict);
const response = (description: string, schema: object) => ({ description, content: { 'application/json': { schema } } });
const error = (description: string) => response(description, err);
const errors = { 400: error('Invalid request'), 401: error('Authentication required'), 403: error('Private workspace content denied'),
  404: error('Task or checkpoint not found'), 408: error('Request cancelled'), 409: error('Workspace identity or state conflict'),
  413: error('Workspace size limit exceeded'), 415: error('Unsupported file'), 429: error('Preview capacity reached'),
  500: error('Workspace operation failed'), 503: error('Native workspace unavailable') };
const parameters = [{ name: 'projectId', in: 'path', required: true, schema: text }, { name: 'taskId', in: 'path', required: true, schema: text }];
const fileParameter = { name: 'path', in: 'query', required: true, schema: path };
const base = '/v1/projects/{projectId}/tasks/{taskId}/workspace';
/** Additional task workspace inspection paths. Merge after existing workspace paths. */
export const workspaceInspectionOpenApiPaths = {
  [`${base}/independent-review`]: { parameters, post: { operationId: 'reviewTaskWorkspaceIndependently',
    description: 'Checks bounded captured sources and evidence without running project code. Returns a conflict if observed inputs change during review. Filesystem traversal is not atomic.',
    responses: { 200: response('Bounded independent review and evidence freshness', independentWorkspaceReviewSchema), ...errors,
      502: error('Invalid review response') } } },
  [`${base}/context`]: { parameters, get: { operationId: 'getTaskWorkspaceContext', description: 'Returns authorized local host and repository context.',
    responses: { 200: response('Local workspace context', workspaceContextSchema), ...errors } } },
  [`${base}/environments`]: { parameters, get: { operationId: 'listTaskWorkspaceEnvironments',
    responses: { 200: response('Runtime execution capabilities', workspaceEnvironmentsSchema), ...errors } } },
  [`${base}/evidence`]: { parameters, get: { operationId: 'listTaskWorkspaceEvidence',
    responses: { 200: response('Verification evidence with current snapshot status', workspaceEvidenceSchema), ...errors } } },
  [`${base}/git-diff`]: { parameters: [...parameters, fileParameter], get: { operationId: 'getTaskWorkspaceGitDiff',
    description: 'Compares a bounded safe workspace file against its committed Git blob. Untracked files have an empty original and null original hash. Deleted files have an empty modified version and null modified hash.',
    responses: { 200: response('Committed and current file content', workspaceGitDiffSchema), ...errors } } },
  [`${base}/preview`]: { parameters: [...parameters, fileParameter], post: { operationId: 'previewTaskWorkspaceHtml',
    description: 'Creates a short-lived one-use sandbox URL for an authorized HTML file of at most 20,000 bytes.',
    responses: { 201: response('Sandbox preview capability', workspacePreviewSchema), ...errors } } },
  [`${base}/checkpoints`]: { parameters, get: { operationId: 'listTaskWorkspaceCheckpoints',
    responses: { 200: response('Applied patch checkpoints', workspaceCheckpointsSchema), ...errors } } },
  [`${base}/checkpoints/{checkpointId}/restore`]: { parameters: [...parameters, { name: 'checkpointId', in: 'path', required: true, schema: text }],
    post: { operationId: 'proposeTaskWorkspaceCheckpointRestore', description: 'Creates a pending restore proposal after verifying the current file hash. Separate write approval is required.',
      responses: { 201: response('Pending restore proposal', proposal), ...errors } } }
};

export const workspaceBrowserPathSchema = Type.String({ maxLength: 1000 });
export const workspaceBrowserDirectoryPage = Type.Object({
  path: workspaceBrowserPathSchema,
  entries: Type.Array(Type.Object({
    name: Type.String({ minLength: 1, maxLength: 255 }), path: workspaceBrowserPathSchema,
    kind: Type.Union([Type.Literal('file'), Type.Literal('directory')]),
    size: Type.Integer({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER })
  }, { additionalProperties: false }), { maxItems: 256 }),
  truncated: Type.Boolean()
}, { additionalProperties: false });
export const workspaceBrowserFile = Type.Object({
  path: workspaceBrowserPathSchema,
  text: Type.String({ maxLength: 65_536 }),
  sha256: Type.String({ pattern: '^[a-f0-9]{64}$' }),
  bytes: Type.Integer({ minimum: 0, maximum: 65_536 })
}, { additionalProperties: false });
export const workspaceBrowserSearch = Type.Object({
  matches: Type.Array(Type.Object({
    path: workspaceBrowserPathSchema, line: Type.Integer({ minimum: 1 }), excerpt: Type.String({ maxLength: 500 })
  }, { additionalProperties: false }), { maxItems: 50 }),
  filesScanned: Type.Integer({ minimum: 0, maximum: 128 }),
  bytesScanned: Type.Integer({ minimum: 0, maximum: 8_388_608 }),
  truncated: Type.Boolean()
}, { additionalProperties: false });
