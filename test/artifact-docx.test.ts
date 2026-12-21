import assert from 'node:assert/strict';
import test from 'node:test';
import { strFromU8, unzipSync } from 'fflate';
import { ArtifactDocxError, renderMarkdownDocx } from '../src/artifact-docx.js';
import { parseDocument } from '../src/documents.js';

test('DOCX renderer creates a parseable formatted document and omits executable markup and external resources', async () => {
  const markdown = [
    '# Revision One',
    '',
    'A **bold** sentence with `code`, ~~removed~~, and [safe label](https://example.invalid/private).',
    '',
    '- First bullet',
    '- Second bullet',
    '',
    '1. First step',
    '2. Second step',
    '',
    '> A quoted note.',
    '',
    '| Name | Value |',
    '| --- | --- |',
    '| One | First cell |',
    '',
    '<script>must not execute</script>',
    '',
    '![accessible alt text](https://example.invalid/pixel.png)'
  ].join('\n');
  const bytes = await renderMarkdownDocx(markdown);
  assert.deepEqual([...bytes.subarray(0, 4)], [0x50, 0x4b, 0x03, 0x04]);

  const parsed = await parseDocument({ name: 'revision.docx', bytes });
  const text = parsed.chunks.map(chunk => chunk.text).join('\n');
  assert.match(text, /Revision One/u);
  assert.match(text, /bold/u);
  assert.match(text, /code/u);
  assert.match(text, /safe label/u);
  assert.match(text, /First bullet/u);
  assert.match(text, /Second step/u);
  assert.match(text, /quoted note/u);
  assert.match(text, /First cell/u);
  assert.match(text, /accessible alt text/u);
  assert.doesNotMatch(text, /example\.invalid|must not execute|<script>/u);

  const archive = unzipSync(bytes);
  const relationshipFiles = Object.entries(archive).filter(([name]) => name.endsWith('.rels'));
  for (const [, content] of relationshipFiles) {
    const xml = strFromU8(content);
    assert.doesNotMatch(xml, /TargetMode="External"/u, 'Generated DOCX must not contain external relationships.');
  }
  assert.ok(Object.keys(archive).includes('word/document.xml'));
});

test('DOCX renderer enforces source, complexity and table bounds', async () => {
  await assert.rejects(renderMarkdownDocx('x'.repeat(256_001)), error =>
    error instanceof ArtifactDocxError && error.code === 'ARTIFACT_DOCX_SOURCE_TOO_LARGE');
  await assert.rejects(renderMarkdownDocx('# Too many tokens\n\n'.repeat(4_100)), error =>
    error instanceof ArtifactDocxError && error.code === 'ARTIFACT_DOCX_TOO_COMPLEX');
  const tooWideTable = `| ${Array.from({ length: 21 }, (_, index) => `C${index}`).join(' | ')} |\n| ${Array(21).fill('---').join(' | ')} |\n| ${Array(21).fill('V').join(' | ')} |`;
  await assert.rejects(renderMarkdownDocx(tooWideTable), error =>
    error instanceof ArtifactDocxError && error.code === 'ARTIFACT_DOCX_TABLE_LIMIT_EXCEEDED');
});

test('DOCX renderer observes cancellation before work and during bounded token conversion', async () => {
  const alreadyCancelled = new AbortController();
  alreadyCancelled.abort();
  await assert.rejects(renderMarkdownDocx('# Cancelled', { signal: alreadyCancelled.signal }), error =>
    error instanceof ArtifactDocxError && error.code === 'ARTIFACT_DOCX_CANCELLED');

  const controller = new AbortController();
  const exportPromise = renderMarkdownDocx(Array.from({ length: 160 }, (_, index) => `Paragraph ${index}`).join('\n\n'), { signal: controller.signal });
  setImmediate(() => controller.abort());
  await assert.rejects(exportPromise, error => error instanceof ArtifactDocxError && error.code === 'ARTIFACT_DOCX_CANCELLED');
});
