import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { ApiError, createApi, MAX_PROJECT_ARTIFACT_PDF_BYTES } from '../src/api';

const originalFetch = globalThis.fetch;
const artifactId = '12345678-1234-4234-8234-123456789abc';
const pdfBytes = new TextEncoder().encode('%PDF-1.7\nECHA revision 3\n');

afterEach(() => { globalThis.fetch = originalFetch; });

test('PDF export requests and downloads the exact immutable revision with validated headers and bytes', async () => {
  let requestedUrl = '';
  let requestAuthorization = '';
  let requestCache: RequestCache | undefined;
  let requestSignal: AbortSignal | null = null;
  const signalController = new AbortController();
  globalThis.fetch = (async (input, init) => {
    requestedUrl = String(input);
    requestAuthorization = new Headers(init?.headers).get('authorization') ?? '';
    requestCache = init?.cache;
    requestSignal = init?.signal ?? null;
    return new Response(pdfBytes, { headers: {
      'content-type': 'application/pdf',
      'content-disposition': 'attachment; filename="echa-response-12345678-v3.pdf"',
      'content-length': String(pdfBytes.byteLength)
    } });
  }) as typeof fetch;

  const result = await createApi('pdf-client-token').downloadProjectArtifactPdf('project / one', artifactId, 3, signalController.signal);
  assert.equal(requestedUrl, `/v1/projects/project%20%2F%20one/artifacts/${artifactId}/versions/3/export.pdf`);
  assert.equal(requestAuthorization, 'Bearer pdf-client-token');
  assert.equal(requestCache, 'no-store');
  assert.equal(requestSignal, signalController.signal);
  assert.equal(result.fileName, 'echa-response-12345678-v3.pdf');
  assert.equal(result.blob.type, 'application/pdf');
  assert.deepEqual(new Uint8Array(await result.blob.arrayBuffer()), pdfBytes);
});

test('PDF export rejects invalid versions before making a request', async () => {
  let calls = 0;
  globalThis.fetch = (async () => { calls++; return new Response(); }) as typeof fetch;
  const api = createApi('pdf-client-token');

  for (const version of [0, -1, 1.5, Number.NaN, Number.MAX_SAFE_INTEGER, 1_000_001]) {
    await assert.rejects(api.downloadProjectArtifactPdf('project', artifactId, version), error =>
      error instanceof ApiError && error.status === 400 && error.code === 'PROJECT_ARTIFACT_VERSION_INVALID');
  }
  await assert.rejects(api.downloadProjectArtifactPdf('project', 'bad-id', 1), error =>
    error instanceof ApiError && error.status === 400 && error.code === 'PROJECT_ARTIFACT_ID_INVALID');
  assert.equal(calls, 0);
});

test('PDF export rejects unsafe MIME types, filenames, lengths, size claims, and non-PDF bodies', async () => {
  const api = createApi('pdf-client-token');
  const invalidResponses = [
    new Response(pdfBytes, { headers: {
      'content-type': 'text/html', 'content-disposition': 'attachment; filename="echa-response-12345678-v3.pdf"',
      'content-length': String(pdfBytes.byteLength)
    } }),
    new Response(pdfBytes, { headers: {
      'content-type': 'application/pdf', 'content-disposition': 'attachment; filename="../../report.pdf"',
      'content-length': String(pdfBytes.byteLength)
    } }),
    new Response(pdfBytes, { headers: {
      'content-type': 'application/pdf', 'content-disposition': 'attachment; filename="echa-response-12345678-v3.pdf"',
      'content-length': String(pdfBytes.byteLength + 1)
    } }),
    new Response(new TextEncoder().encode('<html>not a PDF</html>'), { headers: {
      'content-type': 'application/pdf', 'content-disposition': 'attachment; filename="echa-response-12345678-v3.pdf"',
      'content-length': String('<html>not a PDF</html>'.length)
    } }),
    new Response(pdfBytes, { headers: {
      'content-type': 'application/pdf', 'content-disposition': 'attachment; filename="echa-response-12345678-v3.pdf"',
      'content-length': String(MAX_PROJECT_ARTIFACT_PDF_BYTES + 1)
    } })
  ];

  for (const response of invalidResponses) {
    globalThis.fetch = (async () => response) as typeof fetch;
    await assert.rejects(api.downloadProjectArtifactPdf('project', artifactId, 3), error =>
      error instanceof ApiError && error.status === 502 && error.code === 'PROJECT_ARTIFACT_PDF_INVALID');
  }
});

test('PDF export bounds streamed bytes even when a server understates Content-Length', async () => {
  const api = createApi('pdf-client-token');
  globalThis.fetch = (async () => new Response(new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(pdfBytes);
      controller.close();
    }
  }), { headers: {
    'content-type': 'application/pdf',
    'content-disposition': 'attachment; filename="echa-response-12345678-v3.pdf"',
    'content-length': String(pdfBytes.byteLength - 1)
  } })) as typeof fetch;
  await assert.rejects(api.downloadProjectArtifactPdf('project', artifactId, 3), error =>
    error instanceof ApiError && error.status === 502 && error.code === 'PROJECT_ARTIFACT_PDF_INVALID');
});
