import { Type } from 'typebox';
import { researchMultiSearchInput, researchMultiSearchResponse } from './research-multi-search.js';
import { researchSourceRecheckInput } from './research-source-recheck.js';

const strict = { additionalProperties: false };
const string = Type.String();
const nullableString = Type.Union([string, Type.Null()]);
const sha256 = Type.String({ pattern: '^[a-f0-9]{64}$' });
const sourceId = Type.String({ pattern: '^[1-9][0-9]{0,15}$', description: 'Remote research snapshot ID; must be a safe integer in the remote ID range.' });
const line = Type.Integer({ minimum: 1 });
const basis = Type.Union([Type.Literal('unknown'), Type.Literal('publisher-meta'), Type.Literal('article-jsonld')]);
const errorSchema = Type.Object({ error: string }, strict);
export const researchSearchInputSchema = Type.Object({ query: Type.String({ minLength: 1, maxLength: 300 }), consent: Type.Literal(true) }, strict);
export const researchPlanInputSchema = Type.Object({ objective: Type.String({ minLength: 1, maxLength: 300 }) }, strict);
export const researchPlanResponseSchema = Type.Object({ queries: Type.Array(Type.Object({
  query: Type.String({ minLength: 1, maxLength: 300 }), purpose: Type.Union([Type.Literal('objective'), Type.Literal('focused')])
}, strict), { minItems: 1, maxItems: 4 }) }, strict);
export const researchSourceInputSchema = Type.Object({ url: Type.String({ minLength: 1, maxLength: 2048 }), consent: Type.Literal(true) }, strict);
export const researchSourceSchema = Type.Object({ sourceId, url: string, title: string, sha256,
  bytes: Type.Integer({ minimum: 1, maximum: 800_000 }), fetchedAt: string, modifiedAt: nullableString,
  publishedAt: nullableString, publicationBasis: basis }, strict);
const searchResult = Type.Object({ url: string, title: string, snippet: string,
  engines: Type.Array(string, { maxItems: 8 }), publishedAt: nullableString }, strict);
const support = Type.Object({ sourceId, sha256, startLine: line, endLine: line, quote: string }, strict);
const assessment = Type.Object({ sourceId, sha256, origin: nullableString,
  publication: Type.Object({ date: nullableString, basis: Type.Union([Type.Literal('publisher-metadata'), Type.Literal('search-index'), Type.Literal('unknown')]) }, strict),
  modifiedAt: nullableString, fetchedAt: nullableString, observations: Type.Array(string) }, strict);
const disagreement = Type.Object({ subject: string, unit: string,
  statements: Type.Array(Type.Object({ sourceId, value: string, support }, strict)) }, strict);
const statement = Type.Object({ subject: string, predicate: string,
  polarity: Type.Union([Type.Literal('affirmed'), Type.Literal('negated')]), support }, strict);
export const researchCompareSchema = Type.Object({ sources: Type.Array(assessment, { maxItems: 20 }),
  disagreements: Type.Array(disagreement, { maxItems: 20 }), sharedOrigins: Type.Array(Type.Array(sourceId)),
  passageComparisons: Type.Array(Type.Object({ subject: string, predicate: string, kind: Type.Literal('potential-disagreement'),
    statements: Type.Array(statement) }, strict), { maxItems: 20 }),
  passageOverlaps: Type.Array(Type.Object({ kind: Type.Literal('repeated-sentence'),
    supports: Type.Tuple([support, support]) }, strict), { maxItems: 20 }), truncated: Type.Boolean(),
  focusCoverage: Type.Optional(Type.Array(Type.Object({ sourceId, sha256, startLine: Type.Union([line, Type.Null()]),
    endLine: Type.Union([line, Type.Null()]), lineCount: line, matchedTerms: Type.Integer({ minimum: 0, maximum: 16 }) }, strict), { maxItems: 20 })) }, strict);
const citationReference = Type.Object({ sourceId, sha256, startLine: line, endLine: line }, strict);
const quoteContext = Type.Object({ kind: Type.Union([Type.Literal('complete-lines'), Type.Literal('partial-lines'),
  Type.Literal('ambiguous'), Type.Literal('not-found'), Type.Literal('source-unavailable')]),
  matches: Type.Array(Type.Object({ startLine: line, endLine: line, completeLines: Type.Boolean() }, strict), { maxItems: 8 }),
  additionalMatches: Type.Boolean() }, strict);
const reportClaim = Type.String({ minLength: 1, maxLength: 2000 });
const reportQuote = Type.String({ minLength: 8, maxLength: 4000 });
const reviewKey = Type.String({ pattern: '^[a-f0-9]{64}$' });
const reviewDecision = Type.Union([Type.Literal('accept'), Type.Literal('reject')]);
const reviewContext = Type.Object({ lines: Type.Array(Type.Object({ number: line, text: Type.String({ maxLength: 250 }),
  truncated: Type.Boolean() }, strict), { minItems: 1, maxItems: 8 }), omittedLines: Type.Boolean() }, strict);
export const researchReportEntriesSchema = Type.Array(Type.Object({ claim: reportClaim, quote: reportQuote, citation: citationReference,
  review: Type.Optional(Type.Object({ key: reviewKey, decision: reviewDecision }, strict)) }, strict), { minItems: 1, maxItems: 20 });
export const researchReportInputSchema = Type.Object({ mode: Type.Union([Type.Literal('draft'), Type.Literal('final')]),
  entries: researchReportEntriesSchema }, strict);
export const researchReportResponseSchema = Type.Object({ mode: Type.Union([Type.Literal('draft'), Type.Literal('final')]), ready: Type.Boolean(),
  // Older immutable receipts predate cross-claim conflict checks.
  claimConflicts: Type.Optional(Type.Array(Type.Object({ firstIndex: Type.Integer({ minimum: 0, maximum: 19 }),
    secondIndex: Type.Integer({ minimum: 0, maximum: 19 }) }, strict), { maxItems: 100 })),
  sourceGroups: Type.Optional(Type.Array(Type.Object({ kind: Type.Union([Type.Literal('shared-origin'), Type.Literal('identical-content')]),
    sourceIndexes: Type.Array(Type.Integer({ minimum: 0, maximum: 19 }), { minItems: 2, maxItems: 20 }) }, strict), { maxItems: 20 })),
  entries: Type.Array(Type.Object({ claim: reportClaim, quote: reportQuote, citation: citationReference,
    status: Type.Union([Type.Literal('supported-quote'), Type.Literal('unsupported-quote'), Type.Literal('source-unavailable')]),
    claimEvidence: Type.Union([Type.Literal('verbatim-statement'), Type.Literal('contradicted-statement'), Type.Literal('review-required'), Type.Literal('unverified')]),
    quoteContext: Type.Optional(quoteContext),
    reviewKey, review: Type.Union([Type.Literal('accepted'), Type.Literal('rejected'), Type.Literal('pending')]),
    sourceContext: Type.Optional(Type.Union([reviewContext, Type.Null()])) }, strict), { maxItems: 20 }),
  // Optional fields preserve readability of previously finalized immutable reports.
  sources: Type.Array(Type.Object({ sourceId, sha256, title: Type.String({ maxLength: 200 }), url: Type.String({ maxLength: 2048 }),
    fetchedAt: Type.Optional(nullableString), modifiedAt: Type.Optional(nullableString), publishedAt: Type.Optional(nullableString),
    publicationBasis: Type.Optional(basis) }, strict), { maxItems: 20 }),
  markdown: Type.String({ maxLength: 400_000 }) }, strict);
export const researchCitationAuditInputSchema = Type.Object({ claims: Type.Array(Type.Object({
  claim: Type.String({ minLength: 1, maxLength: 2000 }), quote: Type.String({ minLength: 8, maxLength: 4000 }),
  citation: citationReference }, strict), { maxItems: 20 }) }, strict);
export const researchCitationAuditResponseSchema = Type.Object({ results: Type.Array(Type.Object({
  claim: string, citation: citationReference, status: Type.Union([Type.Literal('supported-quote'),
    Type.Literal('unsupported-quote'), Type.Literal('source-unavailable')]),
  claimEvidence: Type.Union([Type.Literal('verbatim-statement'), Type.Literal('contradicted-statement'), Type.Literal('review-required'), Type.Literal('unverified')]),
  quoteContext }, strict), { maxItems: 20 }) }, strict);

const reportTitle = Type.String({ minLength: 1, maxLength: 200 });
const revision = Type.Integer({ minimum: 1, maximum: 2147483647 });
const reportMetadata = { id: string, projectId: string, title: reportTitle, revision,
  state: Type.Union([Type.Literal('draft'), Type.Literal('final')]), createdAt: string, updatedAt: string, finalizedAt: nullableString };
export const durableResearchReportCreateSchema = Type.Object({ title: reportTitle, entries: researchReportEntriesSchema }, strict);
export const durableResearchReportUpdateSchema = Type.Object({ expectedRevision: revision, title: reportTitle, entries: researchReportEntriesSchema }, strict);
export const durableResearchReportFinalizeSchema = Type.Object({ expectedRevision: revision }, strict);
export const durableResearchReportDeleteSchema = Type.Object({ expectedRevision: revision }, strict);
export const durableResearchReportDeleteResponseSchema = Type.Object({ deleted: Type.Literal(true) }, strict);
export const durableResearchReportMetadataSchema = Type.Object(reportMetadata, strict);
export const durableResearchReportSchema = Type.Object({ ...reportMetadata, entries: researchReportEntriesSchema,
  report: researchReportResponseSchema, receiptSha256: Type.Union([sha256, Type.Null()]) }, strict);
export const durableResearchReportListSchema = Type.Object({ reports: Type.Array(durableResearchReportMetadataSchema, { maxItems: 100 }) }, strict);

const projectParameter = { name: 'projectId', in: 'path', required: true, schema: Type.String({ minLength: 1, maxLength: 128 }) };
const sourceParameter = { name: 'sourceId', in: 'path', required: true, schema: sourceId };
const response = (description: string, schema: unknown) => ({ description, content: { 'application/json': { schema } } });
const error = (description: string) => response(description, errorSchema);
const auth = error('Authentication required');
const missing = error('Project not found');
const denied = error('Cloud-assisted project privacy is required or the request was cancelled');
const invalid = error('Invalid request or rejected input');
const body = (schema: unknown) => ({ required: true, content: { 'application/json': { schema } } });
const reportParameter = { name: 'reportId', in: 'path', required: true, schema: Type.String({ minLength: 1, maxLength: 128 }) };
const reportErrors = { 400: invalid, 401: auth, 403: denied, 404: missing, 409: error('Revision conflict or explicit review required') };

/** Authenticated gateway paths for project-scoped remote research. */
export const researchOpenApiPaths = {
  '/v1/projects/{projectId}/research/search/multiple': { parameters: [projectParameter], post: {
    operationId: 'searchResearchMultiple', description: 'Search up to four explicitly reviewed queries with bounded concurrency. Returns partial failures and source query attribution.',
    requestBody: body(researchMultiSearchInput), responses: { 200: response('Deduplicated results and query outcomes', researchMultiSearchResponse),
      400: invalid, 401: auth, 403: denied, 404: missing, 502: error('Search unavailable'), 503: error('Search not configured') } } },
  '/v1/projects/{projectId}/research/plan': { parameters: [projectParameter], post: {
    operationId: 'planResearchSearch', description: 'Prepare editable search suggestions locally. No external request is made.',
    requestBody: body(researchPlanInputSchema), responses: { 200: response('Local search plan', researchPlanResponseSchema),
      400: invalid, 401: auth, 404: missing } } },
  '/v1/projects/{projectId}/research/reports': { parameters: [projectParameter],
    get: { operationId: 'listResearchReports', responses: { 200: response('Recent report metadata', durableResearchReportListSchema), ...reportErrors } },
    post: { operationId: 'createResearchReportDraft', description: 'Reuse the same Idempotency-Key for an exact create retry. The key is scoped to the project and expires when the report is deleted. A different body with the same key returns 409.',
      parameters: [{ name: 'Idempotency-Key', in: 'header', required: true, schema: Type.String({ minLength: 1, maxLength: 128, pattern: '\\S' }) }],
      requestBody: body(durableResearchReportCreateSchema), responses: { 200: response('Original report on exact retry', durableResearchReportSchema),
        201: response('Saved draft', durableResearchReportSchema), ...reportErrors } } },
  '/v1/projects/{projectId}/research/reports/{reportId}': { parameters: [projectParameter, reportParameter],
    get: { operationId: 'getResearchReport', responses: { 200: response('Saved report', durableResearchReportSchema), ...reportErrors } },
    put: { operationId: 'updateResearchReportDraft', requestBody: body(durableResearchReportUpdateSchema),
      responses: { 200: response('Updated draft', durableResearchReportSchema), ...reportErrors } },
    delete: { operationId: 'deleteResearchReport', description: 'Permanently deletes the entire draft or final report and its receipt. Final content cannot be modified. The current revision is required.',
      requestBody: body(durableResearchReportDeleteSchema), responses: { 200: response('Deleted report', durableResearchReportDeleteResponseSchema), ...reportErrors } } },
  '/v1/projects/{projectId}/research/reports/{reportId}/finalize': { parameters: [projectParameter, reportParameter], post: {
    operationId: 'finalizeResearchReport', description: 'Revalidate source snapshots and explicit review, then save an immutable receipt. Review does not establish factual truth.',
    requestBody: body(durableResearchReportFinalizeSchema), responses: { 200: response('Final report and receipt', durableResearchReportSchema), ...reportErrors } } },
  '/v1/projects/{projectId}/research/reports/{reportId}/export/{format}': { parameters: [projectParameter, reportParameter,
    { name: 'format', in: 'path', required: true, schema: Type.Union([Type.Literal('pdf'), Type.Literal('docx'), Type.Literal('pptx')]) }], get: {
    operationId: 'exportFinalResearchReport', description: 'Export a receipt-verified final report at the specified revision. Includes source URLs and receipt digest. No external requests are made.',
    parameters: [{ name: 'revision', in: 'query', required: true, schema: revision }], responses: {
      200: { description: 'Document bytes with x-echa-content-sha256 and attachment disposition', content: {
        'application/pdf': { schema: Type.String({ format: 'binary' }) },
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document': { schema: Type.String({ format: 'binary' }) },
        'application/vnd.openxmlformats-officedocument.presentationml.presentation': { schema: Type.String({ format: 'binary' }) } } },
      ...reportErrors, 413: error('Document exceeds rendering limits'), 429: error('Export capacity reached'), 503: error('Export unavailable') } } },
  '/v1/projects/{projectId}/research/report': { parameters: [projectParameter], post: {
    operationId: 'prepareResearchReport', description: 'Build a report from saved, hash-verified sources. Finalization requires explicit review of each exact entry. Review acknowledges content and does not establish factual truth. No external request is made.',
    requestBody: body(researchReportInputSchema), responses: { 200: response('Bounded cited report', researchReportResponseSchema),
      400: invalid, 401: auth, 403: denied, 404: missing, 409: error('Verified quotes and matching explicit reviews are required') } } },
  '/v1/projects/{projectId}/research/sources': { parameters: [projectParameter],
    get: { operationId: 'listRemoteResearchSources', responses: {
      200: response('Hash-verified source metadata', Type.Object({ projectId: string, sources: Type.Array(researchSourceSchema, { maxItems: 32 }) }, strict)),
      401: auth, 404: missing } },
    post: { operationId: 'ingestRemoteResearchSource', description: 'Fetch a public HTTPS source with explicit consent. Requires cloud-assisted project privacy.',
      requestBody: body(researchSourceInputSchema), responses: { 201: response('Saved immutable source version', Type.Object({ source: researchSourceSchema }, strict)),
        400: invalid, 401: auth, 403: denied, 404: missing, 409: error('Project source limit reached'), 502: error('Source unavailable') } } },
  '/v1/projects/{projectId}/research/sources/{sourceId}': { parameters: [projectParameter, sourceParameter],
    delete: { operationId: 'deleteRemoteResearchSource', responses: { 200: response('Whether a source was deleted', Type.Object({ deleted: Type.Boolean() }, strict)),
      400: invalid, 401: auth, 404: missing } } },
  '/v1/projects/{projectId}/research/sources/{sourceId}/recheck': { parameters: [projectParameter, sourceParameter], post: {
    operationId: 'recheckResearchSource', description: 'With explicit consent, compare current public content with the immutable saved source. Requires cloud-assisted privacy.',
    requestBody: body(researchSourceRecheckInput), responses: { 200: response('Source comparison', Type.Object({ sourceId, sha256,
      status: Type.Union([Type.Literal('unchanged'), Type.Literal('changed')]), observedSha256: sha256, checkedAt: string,
      metadataChanges: Type.Array(Type.Union([Type.Literal('title'), Type.Literal('publication'), Type.Literal('modified')]), { maxItems: 3 }) }, strict)),
      400: invalid, 401: auth, 403: denied, 404: missing, 409: error('Source changed or removed'),
      422: error('Source access restricted'), 502: error('Source unavailable') } } },
  '/v1/projects/{projectId}/research/search/status': { parameters: [projectParameter], get: {
    operationId: 'getResearchSearchStatus', responses: { 200: response('Whether a search origin is configured', Type.Object({ configured: Type.Boolean() }, strict)), 401: auth, 404: missing } } },
  '/v1/projects/{projectId}/research/search': { parameters: [projectParameter], post: {
    operationId: 'searchRemoteResearch', description: 'Search may disclose the query to external engines. Requires explicit consent and cloud-assisted project privacy.',
    requestBody: body(researchSearchInputSchema), responses: { 200: response('Filtered search results', Type.Object({ results: Type.Array(searchResult, { maxItems: 10 }) }, strict)),
      400: invalid, 401: auth, 403: denied, 404: missing, 502: error('Search unavailable'), 503: error('Search is not configured') } } },
  '/v1/projects/{projectId}/research/compare': { parameters: [projectParameter], get: {
    operationId: 'compareRemoteResearchEvidence', description: 'Heuristic comparison of up to 20 verified saved sources. Repeat sourceId to select exact versions in order. Without selection, compares the newest 20. Optional focus selects a bounded, relevant passage from each full saved source. Missing, corrupt or foreign selected sources fail the whole request. Disagreements and repeated sentences require review. No external request is made.',
    parameters: [{ name: 'sourceId', in: 'query', required: false, style: 'form', explode: true,
      schema: Type.Array(sourceId, { minItems: 1, maxItems: 20, uniqueItems: true }) },
      { name: 'focus', in: 'query', required: false, schema: Type.String({ minLength: 1, maxLength: 300 }) }],
    responses: { 200: response('Bounded evidence comparison; sources identify the exact compared versions in selection order', researchCompareSchema),
      400: invalid, 401: auth, 403: denied, 404: missing, 409: error('A selected source is unavailable or failed integrity validation') } } },
  '/v1/projects/{projectId}/research/citation-audit': { parameters: [projectParameter], post: {
    operationId: 'auditRemoteResearchCitations', description: 'Checks quotes against hash-verified project sources and cited lines. claimEvidence identifies an exact complete source-line match, a quote requiring claim review, or unverified evidence. Even a verbatim statement does not establish truth. No external request is made.',
    requestBody: body(researchCitationAuditInputSchema), responses: {
      200: response('Citation quote audit', researchCitationAuditResponseSchema), 400: invalid, 401: auth, 403: denied, 404: missing } } }
};
