import assert from 'node:assert/strict';
import test from 'node:test';
import { ingestRemoteResearchSource } from '../src/remote-research-source.js';
import { researchHtmlTitle } from '../src/research-html-title.js';

const fallback = 'docs.example.org';
test('title extraction ignores comments, raw elements, attributes and body content', () => {
  const html = '<!doctype html><!-- <title>Comment</title> --><html><head>' +
    '<script>const t = "<title>Script</title>"</script><template><title>Template</title></template>' +
    '<meta content="<title>Attribute</title>"><title>Real &amp; Useful &#x41;</title></head><body>Text</body></html>';
  assert.equal(researchHtmlTitle(html, fallback), 'Real & Useful A');
  for (const value of ['<!-- <title>Comment</title> -->', '<script>"<title>Script</title>"</script>',
    '<body><title>Body</title></body>', '<p>Body starts implicitly</p><title>Late</title>',
    '<head></head><title>Late</title>', '<head>Body text<title>Late</title>',
    '<title>Unterminated', '<title>Unknown &unrecognized;</title>', '<title>&#xD800;</title>',
    '<title>' + 'x'.repeat(4097) + '</title>']) assert.equal(researchHtmlTitle(value, fallback), fallback);
  assert.equal(researchHtmlTitle('<title>A&nbsp;B &quot;C&quot;</title>', fallback), 'A B "C"');
});

test('ingestion checks the full decoded title for credentials before truncation', async () => {
  const ingest = (html: string) => ingestRemoteResearchSource('project', 'https://docs.example.org/guide', true, {
    projectPrivacy: () => 'cloud-assisted', resolve: async () => ['8.8.8.8'],
    request: async () => ({ status: 200, contentType: 'text/html', body: Buffer.from(html) })
  });
  const key = 'sk-' + 'a'.repeat(32);
  const encoded = Array.from(key, char => `&#${char.codePointAt(0)};`).join('');
  await assert.rejects(ingest(`<html><head><title>${'x'.repeat(205)} ${encoded}</title></head><body>Evidence</body></html>`), /RESEARCH_CONTENT_REJECTED/u);
  const source = await ingest('<!-- <title>Misleading</title> --><html><head><title>Actual &amp; Useful</title></head><body>Evidence</body></html>');
  assert.equal(source.title, 'Actual & Useful');
});
