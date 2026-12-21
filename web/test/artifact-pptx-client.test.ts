import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { ApiError, createApi, MAX_PROJECT_ARTIFACT_PPTX_BYTES } from '../src/api';

const originalFetch = globalThis.fetch;
const artifactId = '12345678-1234-4234-8234-123456789abc';
const mediaType = 'application/vnd.openxmlformats-officedocument.presentationml.presentation';
const pptxBytes = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x0a, 0x00, 0x00, 0x00]);

afterEach(() => { globalThis.fetch = originalFetch; });

test('PPTX client requests the exact revision with authentication and validates the downloaded ZIP', async () => {
  let requestedUrl = '';
  let requestAuthorization = '';
  let requestCache: RequestCache | undefined;
  let requestSignal: AbortSignal | null = null;
  const controller = new AbortController();
  globalThis.fetch = (async (input, init) => {
    requestedUrl = String(input);
    requestAuthorization = new Headers(init?.headers).get('authorization') ?? '';
    requestCache = init?.cache;
    requestSignal = init?.signal ?? null;
    return new Response(pptxBytes, { headers: {
      'content-type': mediaType,
      'content-disposition': 'attachment; filename="echa-response-12345678-v3.pptx"',
      'content-length': String(pptxBytes.byteLength)
    } });
  }) as typeof fetch;
  const result = await createApi('pptx-client-token').downloadProjectArtifactPptx('project / one', artifactId, 3, controller.signal);
  assert.equal(requestedUrl, `/v1/projects/project%20%2F%20one/artifacts/${artifactId}/versions/3/export.pptx`);
  assert.equal(requestAuthorization, 'Bearer pptx-client-token');
  assert.equal(requestCache, 'no-store');
  assert.equal(requestSignal, controller.signal);
  assert.equal(result.fileName, 'echa-response-12345678-v3.pptx');
  assert.equal(result.blob.type, mediaType);
  assert.deepEqual(new Uint8Array(await result.blob.arrayBuffer()), pptxBytes);
});

test('PPTX client rejects invalid versions and artifact IDs before requesting the export', async () => {
  let calls = 0;
  globalThis.fetch = (async () => { calls += 1; return new Response(); }) as typeof fetch;
  const api = createApi('pptx-client-token');
  for (const version of [0, -1, 1.5, Number.NaN, Number.MAX_SAFE_INTEGER, 1_000_001]) {
    await assert.rejects(api.downloadProjectArtifactPptx('project', artifactId, version), error =>
      error instanceof ApiError && error.status === 400 && error.code === 'PROJECT_ARTIFACT_VERSION_INVALID');
  }
  await assert.rejects(api.downloadProjectArtifactPptx('project', 'bad-id', 1), error =>
    error instanceof ApiError && error.status === 400 && error.code === 'PROJECT_ARTIFACT_ID_INVALID');
  assert.equal(calls, 0);
});

test('PPTX client rejects unsafe MIME types, filenames, lengths, oversized claims and non-ZIP bodies', async () => {
  const api = createApi('pptx-client-token');
  const expectedName = 'echa-response-12345678-v3.pptx';
  const invalid = [
    new Response(pptxBytes, { headers: { 'content-type': 'text/html', 'content-disposition': `attachment; filename="${expectedName}"`, 'content-length': String(pptxBytes.byteLength) } }),
    new Response(pptxBytes, { headers: { 'content-type': mediaType, 'content-disposition': 'attachment; filename="../../report.pptx"', 'content-length': String(pptxBytes.byteLength) } }),
    new Response(pptxBytes, { headers: { 'content-type': mediaType, 'content-disposition': `attachment; filename="${expectedName}"`, 'content-length': String(pptxBytes.byteLength + 1) } }),
    new Response(new TextEncoder().encode('<html>not a PowerPoint file</html>'), { headers: { 'content-type': mediaType, 'content-disposition': `attachment; filename="${expectedName}"`, 'content-length': String('<html>not a PowerPoint file</html>'.length) } }),
    new Response(pptxBytes, { headers: { 'content-type': mediaType, 'content-disposition': `attachment; filename="${expectedName}"`, 'content-length': String(MAX_PROJECT_ARTIFACT_PPTX_BYTES + 1) } })
  ];
  for (const response of invalid) {
    globalThis.fetch = (async () => response) as typeof fetch;
    await assert.rejects(api.downloadProjectArtifactPptx('project', artifactId, 3), error =>
      error instanceof ApiError && error.status === 502 && error.code === 'PROJECT_ARTIFACT_PPTX_INVALID');
  }
});

test('PPTX client bounds streamed bytes when Content-Length understates the body', async () => {
  const api = createApi('pptx-client-token');
  globalThis.fetch = (async () => new Response(new ReadableStream<Uint8Array>({
    start(controller) { controller.enqueue(pptxBytes); controller.close(); }
  }), { headers: {
    'content-type': mediaType,
    'content-disposition': 'attachment; filename="echa-response-12345678-v3.pptx"',
    'content-length': String(pptxBytes.byteLength - 1)
  } })) as typeof fetch;
  await assert.rejects(api.downloadProjectArtifactPptx('project', artifactId, 3), error =>
    error instanceof ApiError && error.status === 502 && error.code === 'PROJECT_ARTIFACT_PPTX_INVALID');
});
