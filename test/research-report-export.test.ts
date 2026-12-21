import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { test } from 'node:test';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { parseDocument } from '../src/documents.js';
import { createApi } from '../src/api.js';
import { DurableResearchReports } from '../src/durable-research-reports.js';
import { RemoteResearchStore } from '../src/remote-research-store.js';
import { researchOpenApiPaths } from '../src/research-api-contracts.js';
import { Store } from '../src/storage.js';

const sha = (value: string | Uint8Array) => createHash('sha256').update(value).digest('hex');
test('research export OpenAPI advertises every supported document format', () => {
  const path = researchOpenApiPaths['/v1/projects/{projectId}/research/reports/{reportId}/export/{format}'];
  const format = path.parameters.find(parameter => parameter.name === 'format')!;
  const schema = JSON.stringify(format.schema);
  for (const value of ['pdf', 'docx', 'pptx']) assert.ok(schema.includes(`"const":"${value}"`));
  assert.ok('application/vnd.openxmlformats-officedocument.presentationml.presentation' in path.get.responses[200].content);
});
test('final research documents preserve sources and receipt while enforcing scope and revision', async () => {
  const store = new Store(':memory:'), token = randomBytes(32).toString('hex');
  const api = createApi(store, token), reports = new DurableResearchReports(store), sources = new RemoteResearchStore(store);
  const headers = { authorization: `Bearer ${token}` };
  try {
    const project = store.createProject('Research'), other = store.createProject('Other');
    const quote = 'The station opened in 2024.';
    const source = sources.save(project.id, { url: 'https://example.org/transit', title: 'Transit source', text: quote,
      sha256: sha(quote), fetchedAt: new Date().toISOString(), modifiedAt: null, publishedAt: null, excerpts: [quote] }, 0);
    const entries = [{ claim: quote, quote, citation: { sourceId: source.sourceId, sha256: source.sha256, startLine: 1, endLine: 1 } }];
    const draft = await reports.create(project.id, 'Transit [2024]', entries);
    const route = (projectId: string, revision: number, format = 'pdf') => `/v1/projects/${projectId}/research/reports/${draft.id}/export/${format}?revision=${revision}`;
    assert.equal((await api.request(route(project.id, 1))).status, 401);
    assert.equal((await api.request(route(project.id, 1), { headers })).status, 409);
    const reviewed = entries.map((entry, index) => ({ ...entry, review: { key: draft.report.entries[index]!.reviewKey, decision: 'accept' as const } }));
    await reports.update(project.id, draft.id, 1, 'Transit [2024]', reviewed);
    const final = await reports.finalize(project.id, draft.id, 2);
    assert.equal((await api.request(route(other.id, 3), { headers })).status, 404);
    assert.equal((await api.request(route(project.id, 2), { headers })).status, 409);
    assert.equal((await api.request(route(project.id, 3, 'exe'), { headers })).status, 400);
    assert.equal((await api.request(route(project.id, 3) + '&revision=3', { headers })).status, 400);
    for (const format of ['pdf', 'docx', 'pptx']) {
      const response = await api.request(route(project.id, final.revision, format), { headers });
      assert.equal(response.status, 200); assert.equal(response.headers.get('cache-control'), 'private, no-store');
      const bytes = new Uint8Array(await response.arrayBuffer());
      assert.equal(response.headers.get('x-echa-content-sha256'), sha(bytes));
      assert.equal(Number(response.headers.get('content-length')), bytes.length);
      let text: string;
      if (format === 'pdf') {
        const loading = getDocument({ data: bytes, disableFontFace: true, useSystemFonts: false, useWasm: false });
        const pdf = await loading.promise;
        try {
          const pages: string[] = [];
          for (let n = 1; n <= pdf.numPages; n++) pages.push((await (await pdf.getPage(n)).getTextContent()).items.map(item => 'str' in item ? item.str : '').join(' '));
          text = pages.join('\n');
        } finally { await loading.destroy(); }
      } else {
        text = (await parseDocument({ name: `report.${format}`, bytes })).chunks.map(chunk => chunk.text).join('\n');
      }
      assert.match(text, /Transit \[2024\]/u); assert.match(text, /Report revision 3/u); assert.ok(text.includes(final.id));
      assert.match(text, /The station opened in 2024/u); assert.match(text, /example\.org\/transit/u);
      assert.match(text, new RegExp(final.receiptSha256!, 'u'));
    }
    sources.delete(project.id, source.sourceId);
    assert.equal((await api.request(route(project.id, 3), { headers })).status, 200, 'final receipt remains exportable after source deletion');
    store.setProjectPrivacyPolicy(project.id, 0, 'local-only');
    assert.equal((await api.request(route(project.id, 3), { headers })).status, 403);
  } finally { await api.dispose(); store.close(); }
});
