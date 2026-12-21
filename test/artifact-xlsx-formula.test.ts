import assert from 'node:assert/strict';
import { test } from 'node:test';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { safeWorksheetFormula } from '../src/artifact-xlsx-formula.js';
import { ArtifactXlsxError, renderMarkdownXlsx } from '../src/artifact-xlsx.js';
import { parseDocument } from '../src/documents.js';

test('explicit code-span formulas create local calculated cells while ordinary text stays inert', async () => {
  const source = [
    '| Item | Amount |',
    '| --- | ---: |',
    '| First | `12` |',
    '| Second | `8` |',
    '| Total | `=SUM(B2:B3)` |',
    '| Literal | =SUM(B2:B3) |',
    '| Identifier | 0012 |'
  ].join('\n');
  const bytes = await renderMarkdownXlsx(source);
  const files = unzipSync(bytes);
  const sheet = strFromU8(files['xl/worksheets/sheet2.xml']!);
  assert.match(sheet, /<c r="B2"><v>12<\/v><\/c>/u);
  assert.match(sheet, /<c r="B3"><v>8<\/v><\/c>/u);
  assert.match(sheet, /<c r="B4"><f>SUM\(B2:B3\)<\/f><\/c>/u);
  assert.match(sheet, /<c r="B5" t="inlineStr"><is><t xml:space="preserve">=SUM\(B2:B3\)/u);
  assert.match(sheet, /<c r="B6" t="inlineStr"><is><t xml:space="preserve">0012/u);
  assert.match(strFromU8(files['xl/workbook.xml']!), /fullCalcOnLoad="1"/u);
  const parsed = await parseDocument({ name: 'formula.xlsx', bytes });
  const text = parsed.chunks.map(chunk => chunk.text).join('\n');
  assert.match(text, /First/u);
  assert.match(text, /12/u);
  assert.match(text, /Total/u);
  assert.match(text, /=SUM\(B2:B3\)/u, 'Uncached formulas remain available as inert extracted text.');
  const cached = { ...files, 'xl/worksheets/sheet2.xml': strToU8(sheet.replace('<f>SUM(B2:B3)</f>', '<f>SUM(B2:B3)</f><v>20</v>')) };
  const cachedText = (await parseDocument({ name: 'cached.xlsx', bytes: zipSync(cached) })).chunks.map(chunk => chunk.text).join('\n');
  assert.match(cachedText, /20/u);
  assert.doesNotMatch(cachedText, /B4 Amount: =SUM\(B2:B3\)/u, 'Cached values retain the existing import behavior.');
  for (const [name, content] of Object.entries(files)) {
    if (name.endsWith('.rels')) assert.doesNotMatch(strFromU8(content), /TargetMode="External"/u);
  }
});

test('formula grammar bounds references and rejects dangerous explicit formulas', async () => {
  for (const value of ['=SUM(B2:B3)', '=AVERAGE($B$2,$B$3)', '=B2+B3*2', '=MAX(B2:B3)-MIN(B2:B3)', '=1.25/2']) {
    assert.equal(safeWorksheetFormula(value, 4, 1), value.slice(1), value);
  }
  for (const value of ['=WEBSERVICE("https://example.invalid")', '=HYPERLINK("https://example.invalid")',
    '=cmd|"/C calc"!A0', '=SUM(Sheet2!A1)', '=SUM([other.xlsx]A1)', '=B4', '=B5', '=C4',
    '=SUM(B3:B2)', '=SUM(A1:XFD1)', '=SUM(B2:B3)+NOW()', '=1;2', '=1e3', '=' + '('.repeat(40) + '1' + ')'.repeat(40)]) {
    assert.equal(safeWorksheetFormula(value, 4, 1), null, value);
    if (value.includes('|')) continue; // Unescaped pipes delimit Markdown cells.
    await assert.rejects(renderMarkdownXlsx(`| Name | Amount |\n| --- | --- |\n| First | 12 |\n| Second | 8 |\n| Total | \`${value}\` |`),
      error => error instanceof ArtifactXlsxError && error.code === 'ARTIFACT_XLSX_MARKDOWN_INVALID', value);
  }
});
