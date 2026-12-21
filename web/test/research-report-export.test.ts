import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { test } from 'node:test';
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
