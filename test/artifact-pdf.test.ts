import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { ArtifactPdfError, renderMarkdownPdf } from '../src/artifact-pdf.js';

async function inspectPdf(bytes: Uint8Array): Promise<{ text: string; annotations: unknown[]; pages: number }> {
  const loadingTask = getDocument({ data: new Uint8Array(bytes), disableFontFace: true, enableXfa: false, useSystemFonts: false, useWasm: false });
  const pdf = await loadingTask.promise;
  try {
    const pages: string[] = [];
    const annotations: unknown[] = [];
    for (let index = 1; index <= pdf.numPages; index += 1) {
      const page = await pdf.getPage(index);
      const content = await page.getTextContent();
      pages.push(content.items.map(item => 'str' in item ? item.str : '').join(' '));
      annotations.push(...await page.getAnnotations({ intent: 'display' }));
    }
    return { text: pages.join('\n'), annotations, pages: pdf.numPages };
  } finally {
    await loadingTask.destroy();
  }
}

async function expectPdfCode(operation: Promise<unknown>, code: string): Promise<void> {
  await assert.rejects(operation, error => error instanceof ArtifactPdfError && error.code === code);
}

test('renders structured Markdown with embedded Latin and Devanagari fonts', async () => {
  const pdf = await renderMarkdownPdf([
    '# Project overview',
    '',
    'Café, Ā, and नमस्ते are supported in the generated document.',
    '',
    '- first item',
    '- [x] completed item',
    '',
    '| Name | Value |',
    '| --- | --- |',
    '| count | 17 |',
    '',
    '> A quoted note.',
    '',
    '```ts',
    'const answer = 17;',
    '```',
  ].join('\n'));

  assert.equal(pdf.subarray(0, 5).toString('ascii'), '%PDF-');
  const parsed = await inspectPdf(pdf);
  assert.match(parsed.text, /Project overview/);
  assert.match(parsed.text, /Café/);
  assert.match(parsed.text, /Ā/);
  assert.match(parsed.text, /नमस्ते/);
  assert.match(parsed.text, /completed item/);
  assert.match(parsed.text, /Name/);
  assert.match(parsed.text, /count/);
  assert.match(parsed.text, /A quoted note/);
  assert.match(parsed.text, /const answer = 17/);
  assert.equal(parsed.pages, 1);
  assert.deepEqual(parsed.annotations, []);
});

test('renders visible link and image labels without destinations, HTML or PDF actions', async () => {
  const pdf = await renderMarkdownPdf([
    'See [the safe label](javascript:alert(1)) and ![diagram description](https://invalid.example/pixel.png).',
    '',
    '<script>exfiltrate_secret()</script><img src=x onerror=alert(1)>',
  ].join('\n'));
  const parsed = await inspectPdf(pdf);
  assert.match(parsed.text, /the safe label/);
  assert.match(parsed.text, /diagram description/);
  assert.doesNotMatch(parsed.text, /javascript:|https:|invalid\.example|exfiltrate_secret|onerror/);
  assert.deepEqual(parsed.annotations, []);
});

test('rejects source and token counts beyond fixed resource bounds', async () => {
  await expectPdfCode(renderMarkdownPdf('x'.repeat(256_001)), 'ARTIFACT_PDF_SOURCE_TOO_LARGE');
  await expectPdfCode(renderMarkdownPdf('## section\n\n'.repeat(5_000)), 'ARTIFACT_PDF_TOO_COMPLEX');
});

test('stops during cooperative rendering when the caller cancels', async () => {
  const controller = new AbortController();
  const operation = renderMarkdownPdf(Array.from({ length: 600 }, (_, index) => `## Section ${index}\n\nContent ${index}`).join('\n\n'), { signal: controller.signal });
  setTimeout(() => controller.abort(), 0);
  await expectPdfCode(operation, 'ARTIFACT_PDF_CANCELLED');
});

test('enforces the generated page limit for newline-heavy but byte-bounded Markdown', async () => {
  const source = 'x\n'.repeat(80_000);
  assert.ok(Buffer.byteLength(source, 'utf8') <= 256_000);
  await expectPdfCode(renderMarkdownPdf(source), 'ARTIFACT_PDF_PAGE_LIMIT');
});

test('an already cancelled request produces no PDF', async () => {
  const controller = new AbortController();
  controller.abort();
  await expectPdfCode(renderMarkdownPdf('# should not render', { signal: controller.signal }), 'ARTIFACT_PDF_CANCELLED');
});

test('exports an actual logical structure tree with heading, paragraph, list and table semantics', async () => {
  const bytes = await renderMarkdownPdf('# Overview\n\nIntroductory text.\n\n## Details\n\n- First item\n- Second item\n\n| Name | Count |\n| --- | --- |\n| Apples | 3 |\n\n---\n\n```\nexample code\n```');
  const loading = getDocument({ data: new Uint8Array(bytes), disableFontFace: true, useSystemFonts: false, useWasm: false });
  const pdf = await loading.promise;
  try {
    const page = await pdf.getPage(1);
    const tree = await page.getStructTree();
    assert.ok(tree, 'PDF must contain a structure tree');
    const roles: string[] = [];
    const visit = (node: unknown) => {
      if (!node || typeof node !== 'object') return;
      const value = node as { role?: string; children?: unknown[] };
      if (value.role) roles.push(value.role);
      for (const child of value.children ?? []) visit(child);
    };
    visit(tree);
    for (const role of ['Document', 'H1', 'H2', 'P', 'L', 'LI', 'LBody', 'Table', 'TR', 'TH', 'TD', 'Code']) {
      assert.ok(roles.includes(role), `Missing ${role} in ${roles.join(', ')}`);
    }
    const content = await page.getTextContent();
    assert.match(content.items.map(item => 'str' in item ? item.str : '').join(' '), /Overview/);
    assert.deepEqual(await page.getAnnotations(), []);
    assert.ok(/\/MarkInfo\s+\d+\s+0\s+R/u.test(bytes.toString('latin1')) && /\/Marked\s+true/u.test(bytes.toString('latin1')));
  } finally { await loading.destroy(); }
});

test('keeps tagged text and structure through automatic page breaks', async () => {
  const paragraph = Array.from({ length: 900 }, (_, i) => `word${i}`).join(' ');
  const list = Array.from({ length: 100 }, (_, i) => `- Item number ${i}`).join('\n');
  const table = ['| Name | Value |', '| --- | --- |', ...Array.from({ length: 90 }, (_, i) => `| Row ${i} | Cell ${i} |`)].join('\n');
  const bytes = await renderMarkdownPdf(`# Beginning\n\n${paragraph}\n\n${list}\n\n${table}\n\n## Ending`);
  const loading = getDocument({ data: new Uint8Array(bytes), disableFontFace: true, useSystemFonts: false, useWasm: false });
  const pdf = await loading.promise;
  try {
    assert.ok(pdf.numPages > 2);
    const text: string[] = [];
    let taggedPages = 0;
    for (let i = 1; i <= pdf.numPages; i++) {
      const page = await pdf.getPage(i);
      const tree = await page.getStructTree();
      if (tree) taggedPages++;
      const content = await page.getTextContent({ includeMarkedContent: true });
      text.push(content.items.map(item => 'str' in item ? item.str : '').join(' '));
      let nesting = 0;
      for (const item of content.items) {
        if ('type' in item && (item.type === 'beginMarkedContent' || item.type === 'beginMarkedContentProps')) nesting++;
        if ('type' in item && item.type === 'endMarkedContent') { nesting--; assert.ok(nesting >= 0, 'Unbalanced marked content'); }
      }
      assert.equal(nesting, 0, 'Marked content must close on every page');
      assert.deepEqual(await page.getAnnotations(), []);
    }
    assert.equal(taggedPages, pdf.numPages);
    const joined = text.join(' ');
    for (const term of ['word0', 'word450', 'word899', 'Item number 0', 'Item number 99', 'Row 0', 'Cell 89', 'Ending']) {
      assert.ok(joined.includes(term), `Missing rendered text ${term}`);
    }
    const words = new Set(joined.match(/word\d+/gu));
    assert.equal(words.size, 900, 'Long paragraph must preserve every word');
  } finally { await loading.destroy(); }
});
