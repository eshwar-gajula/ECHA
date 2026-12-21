import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { ApiError } from '../src/api';
import { downloadResearchReportDocument } from '../src/lib/research-report-export';

test('research document download checks scoped name, format, byte count and digest', async () => {
  const original = globalThis.fetch, id = randomUUID(), credential = randomBytes(32).toString('hex');
  const bytes = new TextEncoder().encode('%PDF-1.7 fixture');
  const hash = createHash('sha256').update(bytes).digest('hex');
  const filename = `echa-research-${id.slice(0, 8)}-r3.pdf`;
  let digest = hash, disposition = `attachment; filename="${filename}"`, length = String(bytes.length);
  let observed: { path: string; auth: string | null } | undefined;
  globalThis.fetch = (async (path, options) => {
    observed = { path: String(path), auth: new Headers(options?.headers).get('authorization') };
    return new Response(bytes, { headers: { 'content-type': 'application/pdf', 'content-length': length,
      'content-disposition': disposition, 'x-echa-content-sha256': digest } });
  }) as typeof fetch;
  try {
    const result = await downloadResearchReportDocument(credential, 'project / one', id, 3, 'pdf');
    assert.equal(result.fileName, filename); assert.equal(await result.blob.text(), '%PDF-1.7 fixture');
    assert.deepEqual(observed, { path: `/v1/projects/project%20%2F%20one/research/reports/${id}/export/pdf?revision=3`, auth: `Bearer ${credential}` });
    digest = '0'.repeat(64);
    await assert.rejects(downloadResearchReportDocument(credential, 'project', id, 3, 'pdf'));
    digest = hash; disposition = 'attachment; filename="other.pdf"';
    await assert.rejects(downloadResearchReportDocument(credential, 'project', id, 3, 'pdf'));
    disposition = `attachment; filename="${filename}"`; length = '99999999';
    await assert.rejects(downloadResearchReportDocument(credential, 'project', id, 3, 'pdf'));
    await assert.rejects(downloadResearchReportDocument(credential, 'project', '../other', 3, 'pdf'));
  } finally { globalThis.fetch = original; }
});

test('research presentation download requires the presentation media type and ZIP signature', async () => {
  const original = globalThis.fetch, id = randomUUID(), credential = randomBytes(32).toString('hex');
  let bytes = Uint8Array.from([0x50, 0x4b, 0x03, 0x04, 1, 2, 3]);
  const fileName = `echa-research-${id.slice(0, 8)}-r4.pptx`;
  const media = 'application/vnd.openxmlformats-officedocument.presentationml.presentation';
  let contentType = media;
  globalThis.fetch = (async () => new Response(bytes, { headers: { 'content-type': contentType,
    'content-length': String(bytes.length), 'content-disposition': `attachment; filename="${fileName}"`,
    'x-echa-content-sha256': createHash('sha256').update(bytes).digest('hex') } })) as typeof fetch;
  try {
    assert.equal((await downloadResearchReportDocument(credential, 'project', id, 4, 'pptx')).fileName, fileName);
    contentType = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
    await assert.rejects(downloadResearchReportDocument(credential, 'project', id, 4, 'pptx'));
    contentType = media; bytes = Uint8Array.from([0x50, 0x4b, 0x05, 0x06, 1, 2, 3]);
    await assert.rejects(downloadResearchReportDocument(credential, 'project', id, 4, 'pptx'));
  } finally { globalThis.fetch = original; }
});

test('oversized research download rejects without waiting for stream cancellation', async () => {
  const original = globalThis.fetch, id = randomUUID();
  let cancelled = false;
  globalThis.fetch = (async () => new Response(new ReadableStream<Uint8Array>({
    start(controller) { controller.enqueue(Uint8Array.from([1, 2, 3])); },
    cancel() { cancelled = true; return new Promise<void>(() => {}); }
  }), { headers: { 'content-type': 'application/pdf', 'content-length': '2',
    'content-disposition': `attachment; filename="echa-research-${id.slice(0, 8)}-r1.pdf"`, 'x-echa-content-sha256': '0'.repeat(64) } })) as typeof fetch;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const timeout = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('Cancellation stalled')), 1000); });
    await assert.rejects(Promise.race([downloadResearchReportDocument('token', 'project', id, 1, 'pdf'), timeout]),
      (error: unknown) => error instanceof ApiError && error.status === 502 && error.code === 'RESEARCH_EXPORT_INVALID');
    assert.equal(cancelled, true);
  } finally { if (timer) clearTimeout(timer); globalThis.fetch = original; }
});
