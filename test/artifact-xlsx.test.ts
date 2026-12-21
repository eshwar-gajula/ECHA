import assert from 'node:assert/strict';
import test from 'node:test';
import { strFromU8, unzipSync } from 'fflate';
import { ArtifactXlsxError, renderMarkdownXlsx } from '../src/artifact-xlsx.js';
import { parseDocument } from '../src/documents.js';

test('XLSX renderer creates a parseable summary and table worksheets with string-only cells', async () => {
  const markdown = [
    '# Project report',
    '',
    'A **bold** paragraph with `code`, [a visible label](https://example.invalid/private), and ![image alt](https://example.invalid/image.png).',
    '',
    '- First bullet',
    '- Second bullet',
    '',
    '1. First step',
    '2. Second step',
    '',
    '> A quoted note.',
    '',
    '| Name | Count | Notes |',
    '| --- | ---: | --- |',
    '| Alpha | 42 | First row |',
    '| Beta | 7 | =SUM(1,2) |',
    '',
    '<script>must not execute</script>'
  ].join('\n');
  const bytes = await renderMarkdownXlsx(markdown, { revision: 2 });
  assert.deepEqual([...bytes.subarray(0, 4)], [0x50, 0x4b, 0x03, 0x04]);

  const archive = unzipSync(bytes);
  const workbookXml = strFromU8(archive['xl/workbook.xml']!);
  const summaryXml = strFromU8(archive['xl/worksheets/sheet1.xml']!);
  const tableXml = strFromU8(archive['xl/worksheets/sheet2.xml']!);
  assert.match(workbookXml, /<sheet name="Summary" sheetId="1" r:id="rId1"\/>/u);
  assert.match(workbookXml, /<sheet name="Table 1" sheetId="2" r:id="rId2"\/>/u);
  assert.match(summaryXml, /<c r="B2"[^>]*t="inlineStr"><is><t xml:space="preserve">Project report<\/t>/u);
  assert.match(summaryXml, /<pageSetUpPr fitToPage="1" autoPageBreaks="0"\/>/u);
  assert.match(summaryXml, /<pageSetup paperSize="9" orientation="landscape" fitToWidth="1" fitToHeight="0"\/>/u);
  assert.match(tableXml, /<c r="A1"[^>]*t="inlineStr"><is><t xml:space="preserve">Name<\/t>/u);
  assert.match(tableXml, /<c r="B2"[^>]*t="inlineStr"><is><t xml:space="preserve">42<\/t>/u);
  assert.match(tableXml, /<c r="C3"[^>]*t="inlineStr"><is><t xml:space="preserve">=SUM\(1,2\)<\/t>/u,
    'Formula-like Markdown text is stored as a plain inline string.');
  assert.match(tableXml, /<pane ySplit="1" topLeftCell="A2"[^>]*state="frozen"\/>/u);
  assert.match(tableXml, /<autoFilter ref="A1:C3"\/>/u);

  const parsed = await parseDocument({ name: 'report.xlsx', bytes });
  const text = parsed.chunks.map(chunk => chunk.text).join('\n');
  assert.match(text, /Project report/u);
  assert.match(text, /visible label/u);
  assert.match(text, /image alt/u);
  assert.match(text, /First bullet/u);
  assert.match(text, /Second step/u);
  assert.match(text, /A quoted note/u);
  assert.match(text, /Alpha/u);
  assert.match(text, /First row/u);
  assert.doesNotMatch(text, /example\.invalid|must not execute/u);

  assert.ok(archive['xl/worksheets/sheet1.xml']);
  assert.ok(archive['xl/worksheets/sheet2.xml']);
  assert.doesNotMatch(strFromU8(archive['xl/worksheets/sheet2.xml']!), /<f(?:\s|>)/u,
    'Worksheet values are serialized as inline strings instead of executable formulas.');
  for (const [name, content] of Object.entries(archive)) {
    if (name.endsWith('.rels')) assert.doesNotMatch(strFromU8(content), /TargetMode="External"/u);
  }
});

test('XLSX renderer bounds source, token depth, table dimensions, table count and cell text', async () => {
  await assert.rejects(renderMarkdownXlsx('x'.repeat(256_001)), error =>
    error instanceof ArtifactXlsxError && error.code === 'ARTIFACT_XLSX_SOURCE_TOO_LARGE');
  await assert.rejects(renderMarkdownXlsx('# Too many tokens\n\n'.repeat(4_100)), error =>
    error instanceof ArtifactXlsxError && error.code === 'ARTIFACT_XLSX_TOO_COMPLEX');

  const tooWideTable = `| ${Array.from({ length: 51 }, (_, index) => `C${index}`).join(' | ')} |\n| ${Array(51).fill('---').join(' | ')} |\n| ${Array(51).fill('V').join(' | ')} |`;
  await assert.rejects(renderMarkdownXlsx(tooWideTable), error =>
    error instanceof ArtifactXlsxError && error.code === 'ARTIFACT_XLSX_TABLE_LIMIT_EXCEEDED');

  const oversizedCell = `| Value |\n| --- |\n| ${'x'.repeat(32_768)} |`;
  await assert.rejects(renderMarkdownXlsx(oversizedCell), error =>
    error instanceof ArtifactXlsxError && error.code === 'ARTIFACT_XLSX_TOO_COMPLEX');

  const manyTables = Array.from({ length: 41 }, (_, index) => `| A | B |\n| --- | --- |\n| ${index} | row |`).join('\n\n');
  await assert.rejects(renderMarkdownXlsx(manyTables), error =>
    error instanceof ArtifactXlsxError && error.code === 'ARTIFACT_XLSX_TABLE_LIMIT_EXCEEDED');
});

test('XLSX renderer observes cancellation before work and during bounded table conversion', async () => {
  const alreadyCancelled = new AbortController();
  alreadyCancelled.abort();
  await assert.rejects(renderMarkdownXlsx('# Cancelled', { signal: alreadyCancelled.signal }), error =>
    error instanceof ArtifactXlsxError && error.code === 'ARTIFACT_XLSX_CANCELLED');

  const table = `| A | B |\n| --- | --- |\n${Array.from({ length: 160 }, (_, index) => `| ${index} | value ${index} |`).join('\n')}`;
  const controller = new AbortController();
  const exportPromise = renderMarkdownXlsx(table, { signal: controller.signal });
  setImmediate(() => controller.abort());
  await assert.rejects(exportPromise, error => error instanceof ArtifactXlsxError && error.code === 'ARTIFACT_XLSX_CANCELLED');
});

test('XLSX renderer rejects invalid revision metadata', async () => {
  await assert.rejects(renderMarkdownXlsx('# Report', { revision: 0 }), error =>
    error instanceof ArtifactXlsxError && error.code === 'ARTIFACT_XLSX_MARKDOWN_INVALID');
});
