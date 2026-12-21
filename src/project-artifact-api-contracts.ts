import { Type } from 'typebox';
import { artifactChartSchema, artifactDiagramSchema } from './artifact-visual-contracts.js';
import { createProjectArtifactFromMessageSchema, projectArtifactIdSchema, projectArtifactListResponseSchema,
  projectArtifactResponseSchema, projectArtifactSaveResponseSchema, projectArtifactVersionResponseSchema,
  projectArtifactVersionsResponseSchema, saveProjectArtifactVersionSchema } from './artifacts.js';

const text = Type.String();
const error = (description: string) => ({ description, content: { 'application/json': {
  schema: Type.Object({ error: text }, { additionalProperties: false }) } } });
const response = (description: string, schema: object) => ({ description, content: { 'application/json': { schema } } });
const errors = { 400: error('Invalid request or missing idempotency key'), 401: error('Authentication required'),
  404: error('Project, source, artifact or revision not found'), 409: error('Source, revision or idempotency conflict'),
  413: error('Artifact content exceeds its byte limit'), 500: error('Artifact response could not be validated') };
const params = [{ name: 'projectId', in: 'path', required: true, schema: projectArtifactIdSchema }];
const artifact = { name: 'artifactId', in: 'path', required: true, schema: projectArtifactIdSchema };
// Route parameters are strings on the wire and accept decimal digits including leading zeroes.
const version = { name: 'version', in: 'path', required: true, schema: Type.String({ pattern: '^\\d{1,7}$' }),
  description: 'Decimal revision number from 1 through 1000000.' };
const idempotency = { name: 'Idempotency-Key', in: 'header', required: true, schema: Type.String({ minLength: 1, maxLength: 128 }) };
const body = (schema: object) => ({ required: true, content: { 'application/json': { schema } } });
const base = '/v1/projects/{projectId}/artifacts';
export const createAuthoredArtifactSchema = Type.Union([
  Type.Object({ kind: Type.Literal('chart'), data: artifactChartSchema }, { additionalProperties: false }),
  Type.Object({ kind: Type.Literal('diagram'), data: artifactDiagramSchema }, { additionalProperties: false }),
  Type.Object({ kind: Type.Literal('document'), data: Type.Object({
    title: Type.String({ minLength: 1, maxLength: 60, description: 'Letters, numbers, spaces, periods, underscores and hyphens. No surrounding whitespace.' }),
    content: Type.String({ minLength: 1, maxLength: 250000, description: 'Markdown body, up to 250000 UTF-8 bytes.' })
  }, { additionalProperties: false }) }, { additionalProperties: false })
]);

/** Merge with the gateway paths alongside the separate document-format exports. */
export const projectArtifactOpenApiPaths = {
  [base]: { parameters: params, get: { operationId: 'listProjectArtifacts', description: 'Lists up to 100 artifact metadata records without content.',
    responses: { 200: response('Bounded artifact metadata', projectArtifactListResponseSchema), ...errors } } },
  [`${base}/authored`]: { parameters: params, post: { operationId: 'createAuthoredProjectArtifact', parameters: [idempotency],
    description: 'Creates an editable document, chart or diagram from validated data. Identical retries return the existing artifact.',
    requestBody: body(createAuthoredArtifactSchema), responses: {
      201: response('Created artifact', projectArtifactResponseSchema), 200: response('Replayed artifact', projectArtifactResponseSchema), ...errors } } },
  [`${base}/from-message`]: { parameters: params, post: { operationId: 'createProjectArtifactFromMessage', parameters: [idempotency],
    description: 'Creates a Markdown artifact from a saved assistant message. Replaying the same idempotency key returns the existing artifact.',
    requestBody: body(createProjectArtifactFromMessageSchema), responses: {
      201: response('Created artifact', projectArtifactResponseSchema), 200: response('Replayed artifact', projectArtifactResponseSchema), ...errors } } },
  [`${base}/{artifactId}`]: { parameters: [...params, artifact],
    get: { operationId: 'getProjectArtifact', responses: { 200: response('Current artifact', projectArtifactResponseSchema), ...errors } },
    put: { operationId: 'saveProjectArtifactVersion', parameters: [idempotency], requestBody: body(saveProjectArtifactVersionSchema),
      description: 'Creates a revision only when expected version and SHA-256 match. Identical idempotent retries return the saved revision.',
      responses: { 201: response('Created revision', projectArtifactSaveResponseSchema), 200: response('Replayed revision', projectArtifactSaveResponseSchema), ...errors } },
    delete: { operationId: 'deleteProjectArtifact', description: 'Deletes the artifact and its saved revisions.',
      responses: { 204: { description: 'Artifact deleted' }, ...errors } } },
  [`${base}/{artifactId}/versions`]: { parameters: [...params, artifact], get: { operationId: 'listProjectArtifactVersions',
    responses: { 200: response('Bounded revision metadata, newest first', projectArtifactVersionsResponseSchema), ...errors } } },
  [`${base}/{artifactId}/versions/{version}`]: { parameters: [...params, artifact, version], get: { operationId: 'getProjectArtifactVersion',
    responses: { 200: response('Immutable artifact revision', projectArtifactVersionResponseSchema), ...errors } } },
  [`${base}/{artifactId}/versions/{version}/export.md`]: { parameters: [...params, artifact, version], get: {
    operationId: 'exportProjectArtifactVersionMarkdown', description: 'Downloads the exact immutable Markdown revision in the authenticated project.',
    responses: { 200: { description: 'Markdown revision attachment', content: { 'text/markdown': { schema: { type: 'string', format: 'binary' } } } }, ...errors } } },
  [`${base}/{artifactId}/download`]: { parameters: [...params, artifact], get: { operationId: 'downloadProjectArtifact',
    description: 'Downloads the current Markdown content as an attachment with a server-generated filename.',
    responses: { 200: { description: 'Markdown attachment', content: { 'text/markdown': { schema: { type: 'string', format: 'binary' } } } }, ...errors } } }
};
