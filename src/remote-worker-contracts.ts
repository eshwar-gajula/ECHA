import { Type } from 'typebox';

const strict = { additionalProperties: false };
const text = Type.String();
const nullable = Type.Union([text, Type.Null()]);
const token = Type.String({ minLength: 43, maxLength: 43 });
const content = Type.String({ minLength: 1, maxLength: 20_000 });
const capacity = Type.Integer({ minimum: 1, maximum: 20_000 });
const capability = Type.Union([Type.Literal('text-summary'), Type.Literal('numeric-stats')]);
const state = Type.Union(['queued', 'leased', 'review', 'completed', 'cancelled'].map(value => Type.Literal(value)));
export const remoteWorkerRegisterSchema = Type.Object({ name: Type.String({ minLength: 1, maxLength: 80 }),
  ttlSeconds: Type.Integer({ minimum: 60, maximum: 86_400 }), capacity: Type.Optional(capacity), capability: Type.Optional(capability) }, strict);
export const remoteJobInputSchema = Type.Object({ input: content, capability: Type.Optional(capability), key: Type.String({ minLength: 1, maxLength: 128, pattern: '^[a-zA-Z0-9._:-]+$' }) }, strict);
export const remoteLeaseInputSchema = Type.Object({ lease: token }, strict);
export const remoteForgetInputSchema = Type.Object({ confirmId: Type.String({ format: 'uuid' }) }, strict);
export const remoteClaimInputSchema = Type.Object({ nonce: Type.String({ pattern: '^\\d{13}\\.[A-Za-z0-9_-]{43}$' }) }, strict);
export const remoteCompleteInputSchema = Type.Object({ lease: token, result: content }, strict);
const worker = Type.Object({ id: text, name: text, capability, capacity, expiresAt: text, revokedAt: nullable, lastSeenAt: nullable }, strict);
const registration = Type.Object({ id: text, name: text, token, expiresAt: text, capability, capacity }, strict);
const review = Type.Object({ jobId: text, decision: Type.Union([Type.Literal('cancel'), Type.Literal('retry')]), retryJobId: nullable, reviewedAt: text }, strict);
const jobState = Type.Object({ id: text, state }, strict);
const job = Type.Object({ id: text, state, input: content, capability, requiredCapacity: Type.Integer({ minimum: 1, maximum: 20_000 }),
  workerId: nullable, result: nullable, forgotten: Type.Boolean(), createdAt: text, updatedAt: text, review: Type.Union([review, Type.Null()]) }, strict);
const claimed = Type.Object({ id: text, input: content, capability, lease: token, expiresAt: text }, strict);
const err = Type.Object({ error: text }, strict);
const response = (description: string, schema: object) => ({ description, content: { 'application/json': { schema } } });
const body = (schema: object) => ({ required: true, content: { 'application/json': { schema } } });
const error = (description: string) => response(description, err);
const errors = { 400: error('Invalid request'), 401: error('Authentication required'), 403: error('Project privacy restricted'),
  404: error('Project or worker not found'), 409: error('Job or lease conflict'), 413: error('Request too large') };
const param = (name: string) => ({ name, in: 'path', required: true, schema: text });
const project = [param('projectId')];
const workerAuth = [{ workerBearerAuth: [] }];
export const remoteWorkerOpenApiPaths = {
  '/v1/projects/{projectId}/remote-workers': { parameters: project,
    get: { operationId: 'listRemoteWorkersAndJobs', responses: { 200: response('Project worker and job metadata', Type.Object({ workers: Type.Array(worker), jobs: Type.Array(job, { maxItems: 100 }) }, strict)), ...errors } },
    post: { operationId: 'registerRemoteWorker', description: 'Registers a bounded worker capability and returns its bearer token once. Requires cloud-assisted project privacy.', requestBody: body(remoteWorkerRegisterSchema),
      responses: { 201: response('One-time worker credential', registration), ...errors } } },
  '/v1/projects/{projectId}/remote-workers/{workerId}/revoke': { parameters: [...project, param('workerId')], post: {
    operationId: 'revokeRemoteWorker', responses: { 200: response('Worker revoked', Type.Object({ revoked: Type.Literal(true) }, strict)), ...errors } } },
  '/v1/projects/{projectId}/remote-jobs': { parameters: project, post: { operationId: 'enqueueRemoteJob',
    description: 'Queues a bounded text-summary job with an idempotency key. Requires cloud-assisted project privacy.', requestBody: body(remoteJobInputSchema),
    responses: { 201: response('Queued or existing job', jobState), ...errors } },
    get: { operationId: 'pageRemoteJobs', description: 'Lists project jobs by state, newest first. The exclusive cursor is the last job ID returned by the preceding page.',
      parameters: [
        { name: 'state', in: 'query', schema: state, description: 'Defaults to review' },
        { name: 'limit', in: 'query', schema: Type.Integer({ minimum: 1, maximum: 100 }), description: 'Defaults to 50' },
        { name: 'before', in: 'query', schema: Type.String({ format: 'uuid' }), description: 'Exclusive project-scoped job cursor' }
      ], responses: { 200: response('Bounded job page', Type.Object({ jobs: Type.Array(job, { maxItems: 100 }), nextBefore: nullable }, strict)), ...errors } } },
  '/v1/projects/{projectId}/remote-jobs/{jobId}/cancel': { parameters: [...project, param('jobId')], post: {
    operationId: 'cancelRemoteJob', description: 'Returns the durable cancellation receipt on an exact project and job retry. Leased work requires review.',
    responses: { 200: response('Cancellation receipt', Type.Object({ jobId: text, state: Type.Union([Type.Literal('cancelled'), Type.Literal('review')]), cancelledAt: text }, strict)), ...errors } } },
  '/v1/projects/{projectId}/remote-jobs/{jobId}/forget': { parameters: [...project, param('jobId')], post: {
    operationId: 'forgetRemoteJob', description: 'Removes text from one completed or cancelled job after explicit confirmation. Retry jobs remain separate.',
    requestBody: body(remoteForgetInputSchema), responses: { 200: response('Forgotten job', Type.Object({ jobId: text, forgotten: Type.Literal(true) }, strict)), ...errors } } },
  '/v1/projects/{projectId}/remote-jobs/{jobId}/retry-reviewed': { parameters: [...project, param('jobId')], post: {
    operationId: 'retryReviewedRemoteJob', responses: { 200: response('Reviewed retry and new job', Type.Object({ id: text, state: Type.Literal('queued'), review }, strict)), ...errors } } },
  '/v1/projects/{projectId}/remote-jobs/{jobId}/cancel-reviewed': { parameters: [...project, param('jobId')], post: {
    operationId: 'cancelReviewedRemoteJob', responses: { 200: response('Review decision', review), ...errors } } },
  '/worker/v1/claim': { post: { operationId: 'claimRemoteJob', security: workerAuth,
    description: 'Claims one eligible job using the worker credential. An optional nonce recovers the same live lease after a lost response for up to two minutes. Stale claims never return another job.',
    requestBody: { ...body(remoteClaimInputSchema), required: false },
    responses: { 200: response('Claimed job or no work', Type.Object({ job: Type.Union([claimed, Type.Null()]) }, strict)), ...errors,
      422: error('Claim nonce expired or clock skew exceeds the allowed window') } } },
  '/worker/v1/jobs/{jobId}/heartbeat': { parameters: [param('jobId')], post: { operationId: 'heartbeatRemoteJob', security: workerAuth,
    requestBody: body(remoteLeaseInputSchema), responses: { 200: response('Lease expiry', Type.Object({ expiresAt: text }, strict)), ...errors } } },
  '/worker/v1/jobs/{jobId}/abandon': { parameters: [param('jobId')], post: { operationId: 'abandonRemoteJob', security: workerAuth,
    description: 'Moves the exact current lease to review after processing fails. The job is never automatically replayed.',
    requestBody: body(remoteLeaseInputSchema), responses: { 200: response('Job moved to review', Type.Object({ id: text, state: Type.Literal('review') }, strict)), ...errors } } },
  '/worker/v1/jobs/{jobId}/complete': { parameters: [param('jobId')], post: { operationId: 'completeRemoteJob', security: workerAuth,
    description: 'Completes a valid lease once. An exact retry by the same authenticated worker returns the stored completion acknowledgment, including after lease expiry. Different results or leases, revoked workers and restricted projects are rejected. No processing is replayed.',
    requestBody: body(remoteCompleteInputSchema), responses: { 200: response('Completed job or matching durable acknowledgment', Type.Object({ id: text, state: Type.Literal('completed') }, strict)), ...errors } } }
};
