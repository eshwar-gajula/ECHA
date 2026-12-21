import { strToU8, zipSync } from 'fflate';
import { marked, type Token, type Tokens } from 'marked';
import { artifactXlsxChartContentTypes, artifactXlsxChartParts } from './artifact-xlsx-chart.js';
import { safeWorksheetFormula } from './artifact-xlsx-formula.js';

export type ArtifactXlsxErrorCode =
  | 'ARTIFACT_XLSX_SOURCE_TOO_LARGE'
  | 'ARTIFACT_XLSX_OUTPUT_TOO_LARGE'
  | 'ARTIFACT_XLSX_TOO_COMPLEX'
  | 'ARTIFACT_XLSX_TABLE_LIMIT_EXCEEDED'
  | 'ARTIFACT_XLSX_CANCELLED'
  | 'ARTIFACT_XLSX_MARKDOWN_INVALID';

export class ArtifactXlsxError extends Error {
  constructor(readonly code: ArtifactXlsxErrorCode, message: string) {
    super(message);
    this.name = 'ArtifactXlsxError';
  }
}

export type RenderMarkdownXlsxOptions = { signal?: AbortSignal; revision?: number };
type SummaryRow = { type: string; content: string };
type Progress = { value: number };
type Sheet = { name: string; rows: string[][]; widths: number[]; headings?: Set<number>; formulas?: Map<string, string>; numbers?: Set<string> };

const MAX_SOURCE_BYTES = 256_000;
const MAX_OUTPUT_BYTES = 8 * 1024 * 1024;
const MAX_TOKENS = 8_000;
const MAX_NESTING = 24;
const MAX_LIST_LEVEL = 8;
const MAX_TABLES = 40;
const MAX_TABLE_ROWS = 1_000;
const MAX_TABLE_COLUMNS = 50;
const MAX_TOTAL_TABLE_ROWS = 5_000;
const MAX_SUMMARY_ROWS = 3_000;
const MAX_CELL_CHARACTERS = 32_767;
const YIELD_EVERY = 64;
const MAIN_NS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const OFFICE_REL_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const PACKAGE_REL_NS = 'http://schemas.openxmlformats.org/package/2006/relationships';
const CONTENT_TYPES_NS = 'http://schemas.openxmlformats.org/package/2006/content-types';

function cancelled(): ArtifactXlsxError {
  return new ArtifactXlsxError('ARTIFACT_XLSX_CANCELLED', 'XLSX export was cancelled.');
}

function checkCancelled(signal?: AbortSignal): void {
  if (signal?.aborted) throw cancelled();
}

async function yieldWhenNeeded(progress: Progress, signal?: AbortSignal): Promise<void> {
  progress.value += 1;
  if (progress.value % YIELD_EVERY !== 0) return;
  await new Promise<void>(resolve => setImmediate(resolve));
  checkCancelled(signal);
}

function safeText(value: string): string {
  let output = '';
  for (const character of value.replace(/\r\n?/gu, '\n').replace(/\t/gu, '    ')) {
    const codePoint = character.codePointAt(0)!;
    const validXml = codePoint === 0x9 || codePoint === 0xa || codePoint === 0xd ||
      (codePoint >= 0x20 && codePoint <= 0xd7ff) || (codePoint >= 0xe000 && codePoint <= 0xfffd) ||
      (codePoint >= 0x10000 && codePoint <= 0x10ffff);
    output += validXml ? character : '\uFFFD';
  }
  return output;
}

function isList(token: Token): token is Tokens.List {
  return token.type === 'list' && 'items' in token && Array.isArray(token.items);
}

function isTable(token: Token): token is Tokens.Table {
  return token.type === 'table' && 'header' in token && Array.isArray(token.header) && 'rows' in token && Array.isArray(token.rows);
}

function childrenOf(token: Token): Token[] {
  const children: Token[] = [];
  if ('tokens' in token && Array.isArray(token.tokens)) children.push(...token.tokens);
  if (isList(token)) for (const item of token.items) children.push(...item.tokens);
  else if (isTable(token)) {
    for (const cell of token.header) children.push(...cell.tokens);
    for (const row of token.rows) for (const cell of row) children.push(...cell.tokens);
  }
  return children;
}

function enforceTokenBounds(tokens: Token[]): void {
  const pending: Array<{ token: Token; depth: number }> = tokens.map(token => ({ token, depth: 0 }));
  let count = 0;
  while (pending.length) {
    const current = pending.pop()!;
    count += 1;
    if (count > MAX_TOKENS || current.depth > MAX_NESTING) {
      throw new ArtifactXlsxError('ARTIFACT_XLSX_TOO_COMPLEX', 'Markdown exceeds the XLSX export complexity limit.');
    }
    for (const child of childrenOf(current.token)) pending.push({ token: child, depth: current.depth + 1 });
  }
}

function inlineText(tokens: Token[], depth = 0): string {
  if (depth > MAX_NESTING) return '';
  let output = '';
  for (const token of tokens) {
    switch (token.type) {
      case 'text': output += token.tokens ? inlineText(token.tokens, depth + 1) : token.text; break;
      case 'escape':
      case 'codespan': output += token.text; break;
      case 'strong':
      case 'em':
      case 'del':
      case 'link': output += inlineText(token.tokens ?? [], depth + 1); break;
      case 'image': output += token.text; break;
      case 'br': output += '\n'; break;
      case 'html':
      case 'def': break;
      default: break;
    }
  }
  return safeText(output);
}

function textOf(token: Token): string {
  if ('tokens' in token && Array.isArray(token.tokens)) return inlineText(token.tokens);
  if ('text' in token && typeof token.text === 'string') return safeText(token.text);
  return '';
}

function assertCellText(value: string): string {
  if (value.length > MAX_CELL_CHARACTERS) {
    throw new ArtifactXlsxError('ARTIFACT_XLSX_TOO_COMPLEX', 'A Markdown cell exceeds the spreadsheet text limit.');
  }
  return value;
}

async function appendList(
  list: Tokens.List, output: SummaryRow[], progress: Progress, signal: AbortSignal | undefined, depth = 0
): Promise<void> {
  if (depth > MAX_LIST_LEVEL) throw new ArtifactXlsxError('ARTIFACT_XLSX_TOO_COMPLEX', 'Markdown list nesting exceeds the XLSX export limit.');
  for (let index = 0; index < list.items.length; index += 1) {
    checkCancelled(signal);
    const item = list.items[index]!;
    const parts: string[] = [];
    for (const token of item.tokens) {
      if (isList(token) || token.type === 'space' || token.type === 'checkbox' || token.type === 'html') continue;
      const value = token.type === 'code' ? safeText(token.text) : textOf(token);
      if (value) parts.push(value);
    }
    const prefix = item.task ? item.checked ? '[x] ' : '[ ] '
      : list.ordered ? (Number(list.start || 1) + index) + '. ' : '• ';
    output.push({
      type: depth ? 'Nested list ' + (depth + 1) : list.ordered ? 'Numbered list' : 'Bullet list',
      content: '  '.repeat(depth) + prefix + parts.join(' ')
    });
    if (output.length > MAX_SUMMARY_ROWS) throw new ArtifactXlsxError('ARTIFACT_XLSX_TOO_COMPLEX', 'Markdown creates too many summary rows.');
    for (const nested of item.tokens) if (isList(nested)) await appendList(nested, output, progress, signal, depth + 1);
    await yieldWhenNeeded(progress, signal);
  }
}

async function summaryRows(tokens: Token[], output: SummaryRow[], progress: Progress, signal?: AbortSignal): Promise<void> {
  for (const token of tokens) {
    checkCancelled(signal);
    switch (token.type) {
      case 'heading': {
        const heading = token as Tokens.Heading;
        output.push({ type: 'Heading ' + heading.depth, content: assertCellText(inlineText(heading.tokens)) });
        break;
      }
      case 'paragraph': output.push({ type: 'Paragraph', content: assertCellText(textOf(token)) }); break;
      case 'text': output.push({ type: 'Text', content: assertCellText(textOf(token)) }); break;
      case 'code': output.push({ type: 'Code', content: assertCellText(safeText((token as Tokens.Code).text)) }); break;
      case 'blockquote':
        for (const nested of (token as Tokens.Blockquote).tokens) {
          if (nested.type === 'paragraph' || nested.type === 'text') output.push({ type: 'Quote', content: assertCellText(textOf(nested)) });
        }
        break;
      case 'list': if (isList(token)) await appendList(token, output, progress, signal); break;
      case 'hr': output.push({ type: 'Separator', content: '' }); break;
      case 'table':
      case 'space':
      case 'def':
      case 'html':
        // Tables receive their own worksheets; raw HTML is omitted.
        break;
      default: break;
    }
    if (output.length > MAX_SUMMARY_ROWS) throw new ArtifactXlsxError('ARTIFACT_XLSX_TOO_COMPLEX', 'Markdown creates too many summary rows.');
    await yieldWhenNeeded(progress, signal);
  }
}

function columnName(index: number): string {
  let current = index + 1;
  let name = '';
  while (current > 0) {
    const remainder = (current - 1) % 26;
    name = String.fromCharCode(65 + remainder) + name;
    current = Math.floor((current - 1) / 26);
  }
  return name;
}

function xmlEscape(value: string): string {
  return value.replace(/&/gu, '&amp;').replace(/</gu, '&lt;').replace(/>/gu, '&gt;')
    .replace(/"/gu, '&quot;').replace(/'/gu, '&apos;');
}

function inlineStringCell(value: string, row: number, column: number, style: number): string {
  const ref = columnName(column) + row;
  const styleAttribute = style ? ' s="' + style + '"' : '';
  return '<c r="' + ref + '"' + styleAttribute + ' t="inlineStr"><is><t xml:space="preserve">' +
    xmlEscape(value) + '</t></is></c>';
}

function worksheetCell(value: string, row: number, column: number, style: number, formulas?: Map<string, string>, numbers?: Set<string>): string {
  const reference = columnName(column) + row;
  const formula = formulas?.get(reference);
  const styleAttribute = style ? ' s="' + style + '"' : '';
  // Omit the cached value until a spreadsheet application calculates it.
  if (formula !== undefined) return '<c r="' + reference + '"' + styleAttribute + '><f>' + xmlEscape(formula) + '</f></c>';
  // Only explicitly marked code-span numbers become numeric cells.
  if (numbers?.has(reference)) {
    return '<c r="' + reference + '"' + styleAttribute + '><v>' + value + '</v></c>';
  }
  return inlineStringCell(value, row, column, style);
}

async function worksheetXml(sheet: Sheet, progress: Progress, signal?: AbortSignal): Promise<string> {
  const width = sheet.widths.length;
  const rowCount = sheet.rows.length;
  const lastCell = columnName(Math.max(0, width - 1)) + Math.max(1, rowCount);
  const columns = sheet.widths.map((size, index) =>
    '<col min="' + (index + 1) + '" max="' + (index + 1) + '" width="' + size + '" customWidth="1"/>').join('');
  const rows: string[] = [];
  for (let rowIndex = 0; rowIndex < rowCount; rowIndex += 1) {
    checkCancelled(signal);
    const rowNumber = rowIndex + 1;
    const values = sheet.rows[rowIndex]!;
    const cells = values.map((value, index) =>
      worksheetCell(value, rowNumber, index, rowNumber === 1 ? 1 : sheet.headings?.has(rowNumber) ? 2 : 0, sheet.formulas, sheet.numbers)).join('');
    const height = rowNumber === 1 ? ' ht="28" customHeight="1"' : '';
    rows.push('<row r="' + rowNumber + '"' + height + '>' + cells + '</row>');
    await yieldWhenNeeded(progress, signal);
  }
  const filter = rowCount && width
    ? '<autoFilter ref="A1:' + columnName(width - 1) + rowCount + '"/>' : '';
  return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<worksheet xmlns="' + MAIN_NS + '"><sheetPr><pageSetUpPr fitToPage="1" autoPageBreaks="0"/></sheetPr>' +
    '<dimension ref="A1:' + lastCell + '"/>' +
    '<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/>' +
    '<selection pane="bottomLeft" activeCell="A2" sqref="A2"/></sheetView></sheetViews>' +
    '<sheetFormatPr defaultRowHeight="20"/><cols>' + columns + '</cols><sheetData>' + rows.join('') + '</sheetData>' +
    filter + '<pageMargins left="0.35" right="0.35" top="0.5" bottom="0.5" header="0.2" footer="0.2"/>' +
    '<pageSetup paperSize="9" orientation="landscape" fitToWidth="1" fitToHeight="0"/></worksheet>';
}

function workbookFiles(sheets: Sheet[], revision: number | undefined, chartCount = 0): Record<string, Uint8Array> {
  const sheetOverrides = sheets.map((_, index) =>
    '<Override PartName="/xl/worksheets/sheet' + (index + 1) + '.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>').join('');
  const contentTypes = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Types xmlns="' + CONTENT_TYPES_NS + '"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
    '<Default Extension="xml" ContentType="application/xml"/>' +
    '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
    '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
    '<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>' +
    '<Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/>' +
    sheetOverrides + artifactXlsxChartContentTypes(chartCount) + '</Types>';
  const rootRelationships = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="' + PACKAGE_REL_NS + '">' +
    '<Relationship Id="rId1" Type="' + OFFICE_REL_NS + '/officeDocument" Target="xl/workbook.xml"/>' +
    '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>' +
    '<Relationship Id="rId3" Type="' + OFFICE_REL_NS + '/extended-properties" Target="docProps/app.xml"/>' +
    '</Relationships>';
  const sheetLinks = sheets.map((sheet, index) =>
    '<sheet name="' + xmlEscape(sheet.name) + '" sheetId="' + (index + 1) + '" r:id="rId' + (index + 1) + '"/>').join('');
  const workbook = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<workbook xmlns="' + MAIN_NS + '" xmlns:r="' + OFFICE_REL_NS + '"><fileVersion appName="ECHA"/>' +
    '<workbookPr date1904="0"/><bookViews><workbookView xWindow="0" yWindow="0" windowWidth="12000" windowHeight="8000" activeTab="0"/></bookViews>' +
    '<sheets>' + sheetLinks + '</sheets><calcPr calcId="191029" fullCalcOnLoad="1"/></workbook>';
  const workbookRelationships = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="' + PACKAGE_REL_NS + '">' +
    sheets.map((_, index) => '<Relationship Id="rId' + (index + 1) + '" Type="' + OFFICE_REL_NS + '/worksheet" Target="worksheets/sheet' + (index + 1) + '.xml"/>').join('') +
    '<Relationship Id="rId' + (sheets.length + 1) + '" Type="' + OFFICE_REL_NS + '/styles" Target="styles.xml"/></Relationships>';
  const styles = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<styleSheet xmlns="' + MAIN_NS + '"><numFmts count="0"/><fonts count="3">' +
    '<font><sz val="11"/><color theme="1"/><name val="Calibri"/><family val="2"/></font>' +
    '<font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/><family val="2"/></font>' +
    '<font><b/><sz val="11"/><color rgb="FF1F2937"/><name val="Calibri"/><family val="2"/></font>' +
    '</fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>' +
    '<fill><patternFill patternType="solid"><fgColor rgb="FF365F91"/><bgColor indexed="64"/></patternFill></fill></fills>' +
    '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>' +
    '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
    '<cellXfs count="3"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf>' +
    '<xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf>' +
    '<xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf></cellXfs>' +
    '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles><dxfs count="0"/>' +
    '<tableStyles count="0" defaultTableStyle="TableStyleMedium2" defaultPivotStyle="PivotStyleLight16"/></styleSheet>';
  const timestamp = new Date().toISOString();
  const subject = revision ? 'Immutable artifact revision ' + revision : 'Immutable project artifact revision';
  const core = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" ' +
    'xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" ' +
    'xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:creator>ECHA</dc:creator><cp:lastModifiedBy>ECHA</cp:lastModifiedBy>' +
    '<dc:title>ECHA artifact export</dc:title><dc:subject>' + xmlEscape(subject) + '</dc:subject>' +
    '<dcterms:created xsi:type="dcterms:W3CDTF">' + timestamp + '</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">' +
    timestamp + '</dcterms:modified></cp:coreProperties>';
  const titles = sheets.map(sheet => '<vt:lpstr>' + xmlEscape(sheet.name) + '</vt:lpstr>').join('');
  const app = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties" ' +
    'xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes"><Application>ECHA</Application>' +
    '<HeadingPairs><vt:vector size="2" baseType="variant"><vt:variant><vt:lpstr>Worksheets</vt:lpstr></vt:variant>' +
    '<vt:variant><vt:i4>' + sheets.length + '</vt:i4></vt:variant></vt:vector></HeadingPairs>' +
    '<TitlesOfParts><vt:vector size="' + sheets.length + '" baseType="lpstr">' + titles + '</vt:vector></TitlesOfParts></Properties>';
  return {
    '[Content_Types].xml': strToU8(contentTypes),
    '_rels/.rels': strToU8(rootRelationships),
    'docProps/core.xml': strToU8(core),
    'docProps/app.xml': strToU8(app),
    'xl/workbook.xml': strToU8(workbook),
    'xl/_rels/workbook.xml.rels': strToU8(workbookRelationships),
    'xl/styles.xml': strToU8(styles)
  };
}

async function renderWorkbook(markdown: string, revision: number | undefined, signal?: AbortSignal): Promise<Buffer> {
  const progress = { value: 0 };
  let tokens: Token[];
  try { tokens = marked.lexer(markdown) as Token[]; }
  catch { throw new ArtifactXlsxError('ARTIFACT_XLSX_MARKDOWN_INVALID', 'Markdown could not be parsed for XLSX export.'); }
  enforceTokenBounds(tokens);
  checkCancelled(signal);

  const summary: SummaryRow[] = [];
  await summaryRows(tokens, summary, progress, signal);
  if (!summary.length) summary.push({ type: 'Content', content: 'This artifact contains no supported Markdown text or tables.' });
  const headings = new Set<number>();
  const overview: string[][] = [['Section type', 'Content']];
  for (const [index, row] of summary.entries()) {
    overview.push([assertCellText(row.type), assertCellText(row.content)]);
    if (row.type.startsWith('Heading ')) headings.add(index + 2);
  }
  const sheets: Sheet[] = [{ name: 'Summary', rows: overview, widths: [20, 100], headings }];
  const tables: Tokens.Table[] = [];
  const charts: unknown[] = [];
  const pending = [...tokens].reverse().map(token => ({ token, depth: 0 }));
  while (pending.length) {
    const current = pending.pop()!;
    if (current.depth > MAX_NESTING) throw new ArtifactXlsxError('ARTIFACT_XLSX_TOO_COMPLEX', 'Markdown nesting exceeds the XLSX export limit.');
    if (isTable(current.token)) tables.push(current.token);
    if (current.token.type === 'code' && (current.token as Tokens.Code).lang?.trim() === 'echa-chart+json') {
      if (charts.length >= 4) throw new ArtifactXlsxError('ARTIFACT_XLSX_TOO_COMPLEX', 'Markdown contains too many charts.');
      try { charts.push(JSON.parse((current.token as Tokens.Code).text) as unknown); }
      catch { throw new ArtifactXlsxError('ARTIFACT_XLSX_MARKDOWN_INVALID', 'Chart data is invalid.'); }
    }
    for (const child of childrenOf(current.token).reverse()) pending.push({ token: child, depth: current.depth + 1 });
  }
  if (tables.length > MAX_TABLES) throw new ArtifactXlsxError('ARTIFACT_XLSX_TABLE_LIMIT_EXCEEDED', 'Markdown contains too many tables for XLSX export.');
  let totalRows = 0;
  for (const [tableIndex, table] of tables.entries()) {
    const width = Math.max(table.header.length, ...table.rows.map(row => row.length));
    if (width < 1 || width > MAX_TABLE_COLUMNS || table.rows.length > MAX_TABLE_ROWS) {
      throw new ArtifactXlsxError('ARTIFACT_XLSX_TABLE_LIMIT_EXCEEDED', 'A Markdown table exceeds the XLSX row or column limit.');
    }
    totalRows += table.rows.length;
    if (totalRows > MAX_TOTAL_TABLE_ROWS) throw new ArtifactXlsxError('ARTIFACT_XLSX_TABLE_LIMIT_EXCEEDED', 'Markdown contains too many spreadsheet rows.');
    const header = Array.from({ length: width }, (_, column) =>
      assertCellText(table.header[column] ? inlineText(table.header[column]!.tokens) || 'Column ' + (column + 1) : 'Column ' + (column + 1)));
    const rows = [header];
    const formulas = new Map<string, string>();
    const numbers = new Set<string>();
    const longest = header.map(value => value.length);
    for (const sourceRow of table.rows) {
      checkCancelled(signal);
      const values = Array.from({ length: width }, (_, column) =>
        assertCellText(sourceRow[column] ? inlineText(sourceRow[column]!.tokens) : ''));
      for (let column = 0; column < width; column++) {
        const tokens = sourceRow[column]?.tokens;
        const cellToken = tokens?.length === 1 ? tokens[0] : undefined;
        // A whole-cell code span beginning with = explicitly requests a formula.
        // Ordinary Markdown text, including = prefixes, remains inert.
        if (cellToken?.type !== 'codespan') continue;
        const rowNumber = rows.length + 1;
        const cell = columnName(column) + rowNumber;
        if (/^-?(?:0|[1-9][0-9]{0,14})(?:\.[0-9]{1,14})?$/u.test(cellToken.text) &&
            cellToken.text.replace(/[-.]/gu, '').length <= 15) {
          numbers.add(cell);
          continue;
        }
        if (!cellToken.text.startsWith('=')) continue;
        const formula = safeWorksheetFormula(cellToken.text, rowNumber, column);
        if (formula === null) throw new ArtifactXlsxError('ARTIFACT_XLSX_MARKDOWN_INVALID', 'A spreadsheet formula is unsupported or references a non-previous cell.');
        formulas.set(cell, formula);
      }
      values.forEach((value, column) => { longest[column] = Math.max(longest[column]!, value.length); });
      rows.push(values);
      await yieldWhenNeeded(progress, signal);
    }
    sheets.push({
      name: 'Table ' + (tableIndex + 1), rows, formulas, numbers,
      widths: longest.map(length => Math.min(48, Math.max(12, Math.min(length, 46) + 2)))
    });
  }

  const chartStart = sheets.length + 1;
  charts.forEach((_, index) => sheets.push({ name: 'Chart ' + (index + 1), rows: [], widths: [28] }));
  const files = workbookFiles(sheets, revision, charts.length);
  for (const [index, sheet] of sheets.entries()) {
    if (index < chartStart - 1) files['xl/worksheets/sheet' + (index + 1) + '.xml'] = strToU8(await worksheetXml(sheet, progress, signal));
  }
  charts.forEach((chart, index) => {
    try { Object.assign(files, artifactXlsxChartParts(chart, index + 1, chartStart + index)); }
    catch { throw new ArtifactXlsxError('ARTIFACT_XLSX_MARKDOWN_INVALID', 'Chart data is invalid.'); }
  });
  checkCancelled(signal);
  const archive = zipSync(files, { level: 6 });
  if (archive.byteLength < 4 || archive.byteLength > MAX_OUTPUT_BYTES) {
    throw new ArtifactXlsxError('ARTIFACT_XLSX_OUTPUT_TOO_LARGE', 'Generated XLSX exceeds the output size limit.');
  }
  return Buffer.from(archive);
}

/** Build a self-contained workbook with a text summary and one sheet per Markdown table.
 * Whole-cell code spans opt into numeric values and bounded formulas, e.g.
 * `12` and `=SUM(B2:B3)`. Other Markdown cells remain inert text. */
export async function renderMarkdownXlsx(markdown: string, options: RenderMarkdownXlsxOptions = {}): Promise<Buffer> {
  checkCancelled(options.signal);
  if (Buffer.byteLength(markdown, 'utf8') > MAX_SOURCE_BYTES) {
    throw new ArtifactXlsxError('ARTIFACT_XLSX_SOURCE_TOO_LARGE', 'Markdown source exceeds the XLSX export size limit.');
  }
  if (options.revision !== undefined && (!Number.isSafeInteger(options.revision) || options.revision < 1 || options.revision > 1_000_000)) {
    throw new ArtifactXlsxError('ARTIFACT_XLSX_MARKDOWN_INVALID', 'Artifact revision metadata is invalid.');
  }
  return renderWorkbook(markdown, options.revision, options.signal);
}
