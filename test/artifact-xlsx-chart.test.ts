import assert from 'node:assert/strict';
import test from 'node:test';
import { strFromU8, unzipSync } from 'fflate';
import { ArtifactXlsxError, renderMarkdownXlsx } from '../src/artifact-xlsx.js';

const chart = { type: 'bar', title: 'Revenue & costs', labels: ['Q1', 'Q2'],
  series: [{ name: 'Revenue', values: [12, -4] }, { name: 'Costs', values: [3, 5] }] };
const fence = (value: unknown) => '~~~echa-chart+json\n' + JSON.stringify(value) + '\n~~~';

test('exports validated chart data as editable numeric cells and linked OOXML chart parts', async () => {
  const files = unzipSync(await renderMarkdownXlsx('# Report\n\n| A | B |\n|---|---|\n| 1 | 2 |\n\n' + fence(chart) + '\n\n' +
    fence({ ...chart, type: 'line' })));
  const xml = (name: string) => { assert.ok(files[name], name); return strFromU8(files[name]!); };
  assert.match(xml('xl/workbook.xml'), /name="Chart 1" sheetId="3"/u);
  assert.match(xml('xl/workbook.xml'), /name="Chart 2" sheetId="4"/u);
  assert.match(xml('[Content_Types].xml'), /PartName="\/xl\/charts\/chart2.xml"/u);
  assert.match(xml('xl/worksheets/sheet3.xml'), /<c r="B3"><v>-4<\/v><\/c>/u);
  assert.match(xml('xl/worksheets/_rels/sheet3.xml.rels'), /\.\.\/drawings\/drawing1.xml/u);
  assert.match(xml('xl/drawings/_rels/drawing1.xml.rels'), /\.\.\/charts\/chart1.xml/u);
  assert.match(xml('xl/charts/chart1.xml'), /<c:barChart>/u);
  assert.match(xml('xl/charts/chart1.xml'), /xmlns:c="http:\/\/schemas\.openxmlformats\.org\/drawingml\/2006\/chart"/u);
  assert.match(xml('xl/charts/chart1.xml'), /Revenue &amp; costs/u);
  assert.match(xml('xl/charts/chart1.xml'), /'Chart 1'!\$B\$2:\$B\$3/u);
  assert.match(xml('xl/charts/chart2.xml'), /<c:lineChart>/u);
  for (const name of Object.keys(files).filter(name => name.endsWith('.rels'))) assert.doesNotMatch(xml(name), /TargetMode="External"/u);
});

test('rejects invalid, excessive and malformed chart blocks without exporting executable formulas', async () => {
  const invalid = (error: unknown) => error instanceof ArtifactXlsxError && error.code === 'ARTIFACT_XLSX_MARKDOWN_INVALID';
  await assert.rejects(renderMarkdownXlsx(fence({ ...chart, series: [{ name: 'Bad', values: ['=1+1', 2] }] })), invalid);
  await assert.rejects(renderMarkdownXlsx('~~~echa-chart+json\n{bad\n~~~'), invalid);
  await assert.rejects(renderMarkdownXlsx(Array(5).fill(fence(chart)).join('\n\n')),
    error => error instanceof ArtifactXlsxError && error.code === 'ARTIFACT_XLSX_TOO_COMPLEX');
  const files = unzipSync(await renderMarkdownXlsx(fence({ ...chart, labels: ['=1+1', 'safe'] })));
  const sheet = strFromU8(files['xl/worksheets/sheet2.xml']!);
  assert.match(sheet, /t="inlineStr".*=1\+1/u); assert.doesNotMatch(sheet, /<f[ >]/u);
});
