/**
 * Bounded, local document text extraction. The parser never executes document
 * content or follows package relationships to external resources.
 */

import { XMLParser, XMLValidator } from 'fast-xml-parser';
import { unzipSync } from 'fflate';
import { getDocument, OPS } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { spawn } from 'node:child_process';
import { realpathSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { isAbsolute, join, posix as posixPath } from 'node:path';

export type DocumentFormat = 'text' | 'markdown' | 'code' | 'html' | 'json' | 'xml' | 'csv' | 'tsv' | 'pdf' | 'docx' | 'xlsx' | 'pptx' | 'image';

export type DocumentReference =
  | { kind: 'line'; line: number }
  | { kind: 'section'; title: string; line: number }
  | { kind: 'json-pointer'; pointer: string }
  | { kind: 'cell'; row: number; column: number; address: string; header?: string; sheet?: string; table?: number }
  | { kind: 'page'; page: number }
  | { kind: 'image'; image: number }
  | { kind: 'paragraph'; paragraph: number }
  | { kind: 'slide'; slide: number }
  | { kind: 'xml-path'; path: string };

export type DocumentChunk = {
  index: number;
  text: string;
  references: DocumentReference[];
};

export type ParsedDocument = {
  name: string;
  format: DocumentFormat;
  byteLength: number;
  chunks: DocumentChunk[];
};

export type DocumentParserLimits = {
  maxBytes: number;
  maxChunks: number;
  chunkCharacters: number;
  overlapCharacters: number;
  maxStructuredNodes: number;
  maxDepth: number;
  maxRows: number;
  maxColumns: number;
  maxArchiveEntries: number;
  maxArchiveBytes: number;
  maxArchiveFileBytes: number;
  maxPdfPages: number;
  maxSlides: number;
  maxOcrPages: number;
  maxOcrPixels: number;
  maxOcrDimension: number;
  ocrTimeoutMs: number;
  maxExtractedCharacters: number;
};

export type ParseDocumentInput = {
  name: string;
  bytes: Uint8Array;
};

export type DocumentIntelligenceErrorCode =
  | 'DOCUMENT_NAME_INVALID'
  | 'DOCUMENT_FORMAT_UNSUPPORTED'
  | 'DOCUMENT_LIMIT_EXCEEDED'
  | 'DOCUMENT_MALFORMED'
  | 'DOCUMENT_OCR_UNAVAILABLE';

export class DocumentIntelligenceError extends Error {
  constructor(readonly code: DocumentIntelligenceErrorCode, message: string) {
    super(message);
    this.name = 'DocumentIntelligenceError';
  }
}

const defaultLimits: DocumentParserLimits = {
  maxBytes: 10_000_000,
  maxChunks: 1_000,
  chunkCharacters: 4_000,
  overlapCharacters: 200,
  maxStructuredNodes: 100_000,
  maxDepth: 128,
  maxRows: 100_000,
  maxColumns: 2_000,
  maxArchiveEntries: 1_024,
  maxArchiveBytes: 24_000_000,
  maxArchiveFileBytes: 8_000_000,
  maxPdfPages: 1_000,
  maxSlides: 1_000,
  maxOcrPages: 20,
  maxOcrPixels: 4_000_000,
  maxOcrDimension: 5_000,
  ocrTimeoutMs: 30_000,
  maxExtractedCharacters: 4_000_000
};

const xmlParser = new XMLParser({
  preserveOrder: true,
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  parseAttributeValue: false,
  parseTagValue: false,
  processEntities: false,
  trimValues: false,
  allowBooleanAttributes: false,
  ignoreDeclaration: true
});

const codeExtensions = new Set([
  '.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.mts', '.cts', '.py', '.rs', '.go', '.java', '.cs', '.c', '.h', '.cpp', '.hpp',
  '.sh', '.ps1', '.bat', '.cmd', '.css', '.scss', '.sql', '.properties', '.gradle', '.graphql', '.proto', '.yaml', '.yml', '.toml', '.ini'
]);

type Unit = { text: string; reference: DocumentReference };
type Span = { start: number; end: number; reference: DocumentReference };

function fail(code: DocumentIntelligenceErrorCode, message: string): never {
  throw new DocumentIntelligenceError(code, message);
}

function resolveLimits(overrides: Partial<DocumentParserLimits> = {}): DocumentParserLimits {
  const limits = { ...defaultLimits, ...overrides };
  const integerBounds: Array<[keyof DocumentParserLimits, number, number]> = [
    ['maxBytes', 1, 50_000_000], ['maxChunks', 1, 10_000], ['chunkCharacters', 64, 100_000],
    ['overlapCharacters', 0, 10_000], ['maxStructuredNodes', 1, 1_000_000], ['maxDepth', 1, 512],
    ['maxRows', 1, 1_000_000], ['maxColumns', 1, 20_000], ['maxArchiveEntries', 1, 100_000],
    ['maxArchiveBytes', 1, 1_000_000_000], ['maxArchiveFileBytes', 1, 1_000_000_000],
    ['maxPdfPages', 1, 100_000], ['maxSlides', 1, 100_000], ['maxOcrPages', 1, 1_000],
    ['maxOcrPixels', 10_000, 50_000_000], ['maxOcrDimension', 128, 20_000], ['ocrTimeoutMs', 100, 120_000],
    ['maxExtractedCharacters', 1, 100_000_000]
  ];
  for (const [key, min, max] of integerBounds) {
    if (!Number.isSafeInteger(limits[key]) || limits[key] < min || limits[key] > max) {
      fail('DOCUMENT_LIMIT_EXCEEDED', `Invalid parser limit: ${key}`);
    }
  }
  if (limits.overlapCharacters >= limits.chunkCharacters) {
    fail('DOCUMENT_LIMIT_EXCEEDED', 'Chunk overlap must be smaller than the chunk size');
  }
  return limits;
}

function safeName(value: string): string {
  if (typeof value !== 'string' || value.length < 1 || value.length > 1024 || /[\u0000-\u001f\u007f<>:"|?*]/.test(value)) {
    fail('DOCUMENT_NAME_INVALID', 'Document name is invalid');
  }
  const name = value.split(/[\\/]/).at(-1) ?? '';
  if (!name || name === '.' || name === '..' || name.length > 255) fail('DOCUMENT_NAME_INVALID', 'Document name is invalid');
  return name;
}

function formatFor(name: string): DocumentFormat {
  const dot = name.lastIndexOf('.');
  const extension = dot > 0 ? name.slice(dot).toLocaleLowerCase() : '';
  const basename = name.toLocaleLowerCase();
  if (extension === '.md' || extension === '.mdx') return 'markdown';
  if (extension === '.html' || extension === '.htm' || extension === '.xhtml') return 'html';
  if (extension === '.json') return 'json';
  if (extension === '.xml') return 'xml';
  if (extension === '.csv') return 'csv';
  if (extension === '.tsv') return 'tsv';
  if (extension === '.pdf') return 'pdf';
  if (extension === '.docx') return 'docx';
  if (extension === '.xlsx') return 'xlsx';
  if (extension === '.pptx') return 'pptx';
  if (['.png', '.jpg', '.jpeg'].includes(extension)) return 'image';
  if (codeExtensions.has(extension)) return 'code';
  if (extension === '.txt' || extension === '.log' || extension === '.rst' || extension === '.adoc') return 'text';
  if (basename === 'makefile' || basename === 'dockerfile' || basename === '.gitignore' || basename === '.dockerignore') return 'code';
  if (basename === 'readme' || basename === 'license' || basename === 'notice') return 'text';
  fail('DOCUMENT_FORMAT_UNSUPPORTED', 'This document format does not have a safe parser adapter');
}

function decodeUtf8(bytes: Uint8Array): string {
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    fail('DOCUMENT_MALFORMED', 'Document is not valid UTF-8 text');
  }
  text = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  if (text.includes('\u0000')) fail('DOCUMENT_MALFORMED', 'Binary content is not accepted by the text parser');
  return text;
}

function markdownUnits(text: string, maxNodes: number): Unit[] {
  const units: Unit[] = [];
  let section = 'Document';
  let start = 0;
  let lineNumber = 1;
  while (start <= text.length) {
    const end = text.indexOf('\n', start);
    const line = text.slice(start, end < 0 ? text.length : end);
    const heading = /^\s{0,3}#{1,6}\s+(.+?)\s*#*\s*$/.exec(line);
    if (heading) section = heading[1]!.trim().slice(0, 300) || 'Untitled section';
    if (line.trim()) {
      units.push({ text: line.trim(), reference: { kind: 'section', title: section, line: lineNumber } });
      if (units.length > maxNodes) fail('DOCUMENT_LIMIT_EXCEEDED', 'Document has too many text blocks');
    }
    if (end < 0) break;
    start = end + 1;
    lineNumber++;
  }
  return units;
}

function lineUnits(text: string, maxNodes: number): Unit[] {
  const units: Unit[] = [];
  let start = 0;
  let lineNumber = 1;
  while (start <= text.length) {
    const end = text.indexOf('\n', start);
    const line = text.slice(start, end < 0 ? text.length : end);
    if (line.trim()) {
      units.push({ text: line, reference: { kind: 'line', line: lineNumber } });
      if (units.length > maxNodes) fail('DOCUMENT_LIMIT_EXCEEDED', 'Document has too many text blocks');
    }
    if (end < 0) break;
    start = end + 1;
    lineNumber++;
  }
  return units;
}

function decodeEntity(entity: string, strict: boolean): string {
  const named: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
  if (Object.hasOwn(named, entity) && (!strict || entity !== 'nbsp')) return named[entity]!;
  const numeric = /^#(?:x([\da-f]+)|(\d+))$/i.exec(entity);
  if (numeric) {
    const point = Number.parseInt(numeric[1] ?? numeric[2]!, numeric[1] ? 16 : 10);
    const validXmlCharacter = !strict || point === 0x9 || point === 0xa || point === 0xd || (point >= 0x20 && point <= 0xd7ff) || (point >= 0xe000 && point <= 0xfffd) || (point >= 0x10000 && point <= 0x10ffff);
    if (point > 0 && point <= 0x10ffff && !(point >= 0xd800 && point <= 0xdfff) && validXmlCharacter) return String.fromCodePoint(point);
    fail('DOCUMENT_MALFORMED', 'Document contains an invalid character reference');
  }
  if (strict) fail('DOCUMENT_MALFORMED', 'XML contains an undeclared entity reference');
  return `&${entity};`;
}

function decodeEntities(text: string, strict: boolean): string {
  if (strict && /&(?!(?:amp|lt|gt|quot|apos|#(?:x[\da-f]+|\d+));)/i.test(text)) {
    fail('DOCUMENT_MALFORMED', 'XML contains a malformed or undeclared entity reference');
  }
  return text.replace(/&([#\w:-]+);/g, (_match, entity: string) => decodeEntity(entity, strict));
}

function htmlUnits(source: string, limits: DocumentParserLimits): Unit[] {
  if (/<(?:script|style|noscript|template)\b[^>]*$/i.test(source))
    fail('DOCUMENT_MALFORMED', 'HTML contains an incomplete raw-text element tag');
  const withHeadings = source
    .replace(/<!--[\s\S]*?(?:-->|$)/g, ' ')
    .replace(/<(script|style|noscript|template)\b[^>]*>[\s\S]*?(?:<\/\1\s*>|$)/gi, ' ')
    .replace(/<h([1-6])\b[^>]*>([\s\S]*?)<\/h\1\s*>/gi, (_match, depth: string, content: string) => `\n${'#'.repeat(Number(depth))} ${content}\n`)
    .replace(/<(?:br|hr)\b[^>]*\/?\s*>/gi, '\n')
    .replace(/<\/(?:p|div|li|tr|section|article|main|header|footer|blockquote|pre|ul|ol|table)\s*>/gi, '\n')
    .replace(/<[^>]*>/g, ' ');
  return markdownUnits(decodeEntities(withHeadings, false), limits.maxStructuredNodes);
}

function pointerPart(value: string): string {
  return value.replaceAll('~', '~0').replaceAll('/', '~1');
}

function assertJsonComplexity(text: string, limits: DocumentParserLimits): void {
  let depth = 0;
  let tokens = 0;
  let inString = false;
  let escaped = false;
  for (let index = 0; index < text.length; index++) {
    const char = text[index]!;
    if (inString) {
      if (escaped) escaped = false;
      else if (char === '\\') escaped = true;
      else if (char === '"') inString = false;
      continue;
    }
    if (char === '"') { inString = true; tokens++; }
    else if (char === '{' || char === '[') { depth++; tokens++; }
    else if (char === '}' || char === ']') depth--;
    else if ((char === 't' || char === 'f' || char === 'n' || char === '-' || /\d/.test(char)) && (index === 0 || /[\s:[,]/.test(text[index - 1]!))) tokens++;
    if (depth > limits.maxDepth) fail('DOCUMENT_LIMIT_EXCEEDED', 'JSON nesting exceeds the parser limit');
    if (tokens > limits.maxStructuredNodes) fail('DOCUMENT_LIMIT_EXCEEDED', 'JSON structure exceeds the parser limit');
  }
}

function jsonUnits(text: string, limits: DocumentParserLimits): Unit[] {
  assertJsonComplexity(text, limits);
  let value: unknown;
  try { value = JSON.parse(text); }
  catch { fail('DOCUMENT_MALFORMED', 'JSON document is malformed'); }
  const units: Unit[] = [];
  const stack: Array<{ value: unknown; path: string; depth: number }> = [{ value, path: '', depth: 0 }];
  let nodes = 0;
  while (stack.length) {
    const item = stack.pop()!;
    nodes++;
    if (nodes > limits.maxStructuredNodes || item.depth > limits.maxDepth) fail('DOCUMENT_LIMIT_EXCEEDED', 'JSON structure exceeds the parser limit');
    if (item.value !== null && typeof item.value === 'object') {
      const entries = Array.isArray(item.value)
        ? item.value.map((child, index) => [String(index), child] as const)
        : Object.entries(item.value as Record<string, unknown>);
      if (entries.length === 0) units.push({ text: `${item.path || '/'}: ${Array.isArray(item.value) ? '[]' : '{}'}`, reference: { kind: 'json-pointer', pointer: item.path } });
      for (let index = entries.length - 1; index >= 0; index--) {
        const [key, child] = entries[index]!;
        stack.push({ value: child, path: `${item.path}/${pointerPart(key)}`, depth: item.depth + 1 });
      }
    } else {
      const rendered = typeof item.value === 'string' ? item.value : String(item.value);
      units.push({ text: `${item.path || '/'}: ${rendered}`, reference: { kind: 'json-pointer', pointer: item.path } });
    }
  }
  return units;
}

function columnName(column: number): string {
  let value = column;
  let label = '';
  while (value > 0) {
    value--;
    label = String.fromCharCode(65 + (value % 26)) + label;
    value = Math.floor(value / 26);
  }
  return label;
}

export function csvRows(text: string, delimiter: string, limits: Pick<DocumentParserLimits, 'maxColumns' | 'maxStructuredNodes' | 'maxRows'>,
  signal?: AbortSignal): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;
  let closedQuote = false;
  let cellsSeen = 0;
  const pushField = () => {
    row.push(field); field = ''; closedQuote = false; cellsSeen++;
    if (row.length > limits.maxColumns || cellsSeen > limits.maxStructuredNodes) fail('DOCUMENT_LIMIT_EXCEEDED', 'Delimited document exceeds the parser limit');
  };
  const pushRow = () => {
    pushField(); rows.push(row); row = [];
    if (rows.length > limits.maxRows) fail('DOCUMENT_LIMIT_EXCEEDED', 'Delimited document has too many rows');
  };
  for (let index = 0; index < text.length; index++) {
    if ((index & 0x3fff) === 0) signal?.throwIfAborted();
    const char = text[index]!;
    if (inQuotes) {
      if (char === '"' && text[index + 1] === '"') { field += '"'; index++; }
      else if (char === '"') { inQuotes = false; closedQuote = true; }
      else field += char;
      continue;
    }
    if (closedQuote && char !== delimiter && char !== '\n' && char !== '\r') fail('DOCUMENT_MALFORMED', 'Delimited document has characters after a quoted cell');
    if (char === '"') {
      if (field.length) fail('DOCUMENT_MALFORMED', 'Quoted cell must start at the beginning of a field');
      inQuotes = true;
    } else if (char === delimiter) pushField();
    else if (char === '\n' || char === '\r') {
      if (char === '\r' && text[index + 1] === '\n') index++;
      pushRow();
    } else field += char;
  }
  if (inQuotes) fail('DOCUMENT_MALFORMED', 'Delimited document has an unterminated quoted cell');
  if (field.length || row.length || closedQuote) pushRow();
  return rows;
}

function delimitedUnits(text: string, delimiter: string, limits: DocumentParserLimits): Unit[] {
  const rows = csvRows(text, delimiter, limits);
  const headers = rows[0] ?? [];
  const units: Unit[] = [];
  for (const [rowIndex, row] of rows.entries()) {
    for (const [columnIndex, value] of row.entries()) {
      if (!value.trim()) continue;
      const header = rowIndex > 0 ? headers[columnIndex]?.trim() : undefined;
      const reference: DocumentReference = {
        kind: 'cell', row: rowIndex + 1, column: columnIndex + 1,
        address: `${columnName(columnIndex + 1)}${rowIndex + 1}`,
        ...(header ? { header: header.slice(0, 300) } : {})
      };
      units.push({ text: header ? `${header}: ${value}` : value, reference });
    }
  }
  return units;
}

function xmlEndOfTag(text: string, start: number): number {
  let quote: string | undefined;
  for (let index = start; index < text.length; index++) {
    const char = text[index]!;
    if (quote) { if (char === quote) quote = undefined; }
    else if (char === '"' || char === "'") quote = char;
    else if (char === '>') return index;
  }
  fail('DOCUMENT_MALFORMED', 'XML contains an unterminated tag');
}

function xmlUnits(text: string, limits: DocumentParserLimits): Unit[] {
  const units: Unit[] = [];
  const stack: Array<{ name: string; path: string; children: Map<string, number> }> = [];
  let roots = 0;
  let index = 0;
  let nodeCount = 0;
  while (index < text.length) {
    if (text[index] !== '<') {
      const next = text.indexOf('<', index);
      const end = next < 0 ? text.length : next;
      const raw = text.slice(index, end);
      if (!stack.length && raw.trim()) fail('DOCUMENT_MALFORMED', 'XML has text outside its root element');
      if (raw.includes(']]>')) fail('DOCUMENT_MALFORMED', 'XML contains a CDATA terminator outside a CDATA section');
      const content = decodeEntities(raw, true).trim();
      if (content) {
        units.push({ text: content, reference: { kind: 'xml-path', path: stack.at(-1)!.path } });
        if (units.length > limits.maxStructuredNodes) fail('DOCUMENT_LIMIT_EXCEEDED', 'XML document has too many text blocks');
      }
      index = end;
      continue;
    }
    if (text.startsWith('<!--', index)) {
      const end = text.indexOf('-->', index + 4);
      if (end < 0) fail('DOCUMENT_MALFORMED', 'XML contains an unterminated comment');
      index = end + 3; continue;
    }
    if (/^<!\s*(?:DOCTYPE|ENTITY)\b/i.test(text.slice(index, index + 32))) fail('DOCUMENT_MALFORMED', 'XML DTDs and entity declarations are not accepted');
    if (text.startsWith('<![CDATA[', index)) {
      const end = text.indexOf(']]>', index + 9);
      if (end < 0 || !stack.length) fail('DOCUMENT_MALFORMED', 'XML contains malformed CDATA');
      const content = text.slice(index + 9, end).trim();
      if (content) {
        units.push({ text: content, reference: { kind: 'xml-path', path: stack.at(-1)!.path } });
        if (units.length > limits.maxStructuredNodes) fail('DOCUMENT_LIMIT_EXCEEDED', 'XML document has too many text blocks');
      }
      index = end + 3; continue;
    }
    if (text.startsWith('<?', index)) {
      const end = text.indexOf('?>', index + 2);
      if (end < 0) fail('DOCUMENT_MALFORMED', 'XML contains an unterminated processing instruction');
      index = end + 2; continue;
    }
    const end = xmlEndOfTag(text, index + 1);
    const raw = text.slice(index + 1, end).trim();
    index = end + 1;
    if (raw.startsWith('!')) fail('DOCUMENT_MALFORMED', 'Unsupported XML declaration');
    const closing = raw.startsWith('/');
    const selfClosing = /\/$/.test(raw);
    const body = raw.replace(/^\//, '').replace(/\/$/, '').trim();
    const nameMatch = /^([A-Za-z_:][\w:.-]*)(?:\s|$)/.exec(body);
    if (!nameMatch) fail('DOCUMENT_MALFORMED', 'XML contains an invalid element name');
    const name = nameMatch[1]!;
    if (closing) {
      if (selfClosing || body.slice(name.length).trim() || stack.at(-1)?.name !== name) fail('DOCUMENT_MALFORMED', 'XML elements are not properly nested');
      stack.pop();
      continue;
    }
    const attributes = body.slice(name.length);
    let attributeIndex = 0;
    const attributeNames = new Set<string>();
    while (attributeIndex < attributes.length) {
      while (/\s/.test(attributes[attributeIndex] ?? '')) attributeIndex++;
      if (attributeIndex >= attributes.length) break;
      const attribute = /^[A-Za-z_:][\w:.-]*/.exec(attributes.slice(attributeIndex));
      if (!attribute) fail('DOCUMENT_MALFORMED', 'XML contains an invalid attribute');
      if (attributeNames.has(attribute[0])) fail('DOCUMENT_MALFORMED', 'XML contains a duplicate attribute');
      attributeNames.add(attribute[0]);
      attributeIndex += attribute[0].length;
      while (/\s/.test(attributes[attributeIndex] ?? '')) attributeIndex++;
      if (attributes[attributeIndex] !== '=') fail('DOCUMENT_MALFORMED', 'XML attribute is missing a value');
      attributeIndex++;
      while (/\s/.test(attributes[attributeIndex] ?? '')) attributeIndex++;
      const quote = attributes[attributeIndex];
      if (quote !== '"' && quote !== "'") fail('DOCUMENT_MALFORMED', 'XML attribute value must be quoted');
      const valueStart = ++attributeIndex;
      const valueEnd = attributes.indexOf(quote, valueStart);
      if (valueEnd < 0 || attributes.slice(valueStart, valueEnd).includes('<')) fail('DOCUMENT_MALFORMED', 'XML attribute value is malformed');
      decodeEntities(attributes.slice(valueStart, valueEnd), true);
      attributeIndex = valueEnd + 1;
    }
    if (++nodeCount > limits.maxStructuredNodes) fail('DOCUMENT_LIMIT_EXCEEDED', 'XML structure exceeds the parser limit');
    if (!stack.length && ++roots > 1) fail('DOCUMENT_MALFORMED', 'XML must have one root element');
    const parent = stack.at(-1);
    const count = (parent?.children.get(name) ?? 0) + 1;
    parent?.children.set(name, count);
    const path = `${parent?.path ?? ''}/${name}[${count}]`;
    if (!selfClosing) {
      stack.push({ name, path, children: new Map() });
      if (stack.length > limits.maxDepth) fail('DOCUMENT_LIMIT_EXCEEDED', 'XML nesting exceeds the parser limit');
    }
  }
  if (stack.length || roots !== 1) fail('DOCUMENT_MALFORMED', 'XML document is incomplete');
  return units;
}

function safeChunkEnd(text: string, end: number): number {
  if (end > 0 && end < text.length) {
    const previous = text.charCodeAt(end - 1);
    const current = text.charCodeAt(end);
    if (previous >= 0xd800 && previous <= 0xdbff && current >= 0xdc00 && current <= 0xdfff) return end - 1;
  }
  return end;
}

function chunkUnits(units: Unit[], limits: DocumentParserLimits): DocumentChunk[] {
  if (!units.length) return [];
  let text = '';
  const spans: Span[] = [];
  for (const unit of units) {
    if (!unit.text) continue;
    if (text) text += '\n';
    const start = text.length;
    text += unit.text;
    spans.push({ start, end: text.length, reference: unit.reference });
  }
  const chunks: DocumentChunk[] = [];
  let firstRelevantSpan = 0;
  for (let start = 0; start < text.length;) {
    const end = safeChunkEnd(text, Math.min(text.length, start + limits.chunkCharacters));
    if (end <= start) fail('DOCUMENT_LIMIT_EXCEEDED', 'Unable to split document into safe text chunks');
    const references = new Map<string, DocumentReference>();
    while (firstRelevantSpan < spans.length && spans[firstRelevantSpan]!.end <= start) firstRelevantSpan++;
    for (let spanIndex = firstRelevantSpan; spanIndex < spans.length && spans[spanIndex]!.start < end; spanIndex++) {
      const span = spans[spanIndex]!;
      if (span.end <= start) continue;
      references.set(JSON.stringify(span.reference), span.reference);
    }
    chunks.push({ index: chunks.length, text: text.slice(start, end), references: [...references.values()] });
    if (chunks.length > limits.maxChunks) fail('DOCUMENT_LIMIT_EXCEEDED', 'Document creates too many chunks');
    if (end === text.length) break;
    start = safeChunkEnd(text, Math.max(start + 1, end - limits.overlapCharacters));
  }
  return chunks;
}

type XmlNode = Record<string, unknown>;

function isObject(value: unknown): value is XmlNode {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function elementName(node: XmlNode): string | undefined {
  return Object.keys(node).find(key => key !== ':@' && key !== '#text');
}

function elementValue(node: XmlNode): unknown {
  const name = elementName(node);
  return name ? node[name] : undefined;
}

function childElements(node: XmlNode): XmlNode[] {
  const children = elementValue(node);
  return Array.isArray(children) ? children.filter(isObject) : isObject(children) ? [children] : [];
}

function directElements(node: XmlNode, name: string): XmlNode[] {
  return childElements(node).filter(child => elementName(child) === name);
}

function findElements(root: unknown, name: string, maxNodes: number): XmlNode[] {
  const result: XmlNode[] = [];
  const stack: Array<{ node: unknown; depth: number }> = (Array.isArray(root) ? [...root] : [root]).reverse().map(node => ({ node, depth: 0 }));
  let visited = 0;
  while (stack.length) {
    const { node, depth } = stack.pop()!;
    if (!isObject(node)) continue;
    if (++visited > maxNodes || depth > 512) fail('DOCUMENT_LIMIT_EXCEEDED', 'Office XML exceeds the parser structure limit');
    const key = elementName(node);
    if (key === name) result.push(node);
    const value = key ? node[key] : undefined;
    if (Array.isArray(value)) {
      for (let index = value.length - 1; index >= 0; index--) stack.push({ node: value[index], depth: depth + 1 });
    } else if (isObject(value)) stack.push({ node: value, depth: depth + 1 });
  }
  return result;
}

function attribute(node: XmlNode, name: string): string | undefined {
  const attrs = node[':@'];
  if (!isObject(attrs)) return undefined;
  const value = attrs[`@_${name}`];
  return typeof value === 'string' ? decodeEntities(value, true) : undefined;
}

function xmlText(root: unknown): string {
  const output: string[] = [];
  const stack: unknown[] = (Array.isArray(root) ? [...root] : [root]).reverse();
  while (stack.length) {
    const node = stack.pop();
    if (!isObject(node)) continue;
    if (Object.hasOwn(node, '#text') && typeof node['#text'] === 'string') {
      output.push(decodeEntities(node['#text'] as string, true));
      continue;
    }
    const key = elementName(node);
    if (!key) continue;
    const local = key.split(':').at(-1);
    if (local === 'delText' || local === 'instrText') continue;
    if (local === 'tab') { output.push('\t'); continue; }
    if (local === 'br' || local === 'cr') { output.push('\n'); continue; }
    const value = node[key];
    if (Array.isArray(value)) {
      for (let index = value.length - 1; index >= 0; index--) stack.push(value[index]);
    } else if (isObject(value)) stack.push(value);
    else if (typeof value === 'string') output.push(decodeEntities(value, true));
  }
  return output.join('');
}

function xmlDocument(bytes: Uint8Array, limits: DocumentParserLimits): unknown {
  const xml = decodeUtf8(bytes);
  if (xml.length > limits.maxArchiveFileBytes || /<!\s*(?:DOCTYPE|ENTITY)\b/i.test(xml)) fail('DOCUMENT_MALFORMED', 'Office XML contains unsupported declarations');
  const validated = xmlUnits(xml, limits);
  if (validated.length > limits.maxStructuredNodes || validated.reduce((size, unit) => size + unit.text.length, 0) > limits.maxExtractedCharacters) {
    fail('DOCUMENT_LIMIT_EXCEEDED', 'Office XML text exceeds the parser limit');
  }
  if (XMLValidator.validate(xml, { allowBooleanAttributes: false }) !== true) fail('DOCUMENT_MALFORMED', 'Office XML is malformed');
  try { return xmlParser.parse(xml) as unknown; }
  catch { fail('DOCUMENT_MALFORMED', 'Office XML is malformed'); }
}

function safeArchivePath(name: string): boolean {
  if (!name || name.length > 512 || name.includes('\\') || name.includes('\0') || name.startsWith('/')) return false;
  const parts = name.split('/');
  if (parts.at(-1) === '') parts.pop();
  return parts.length > 0 && parts.every(part => part !== '' && part !== '.' && part !== '..' && !/^[A-Za-z]:$/.test(part));
}

type OfficeEntryMetadata = { compressedBytes: number; expandedBytes: number };
type OfficeArchiveMetadata = Map<string, OfficeEntryMetadata>;

/** Inspect every central-directory entry without inflating any entry. */
function inspectOfficeArchive(bytes: Uint8Array, limits: DocumentParserLimits): OfficeArchiveMetadata {
  let totalCompressed = 0;
  let totalExpanded = 0;
  const entries: OfficeArchiveMetadata = new Map();
  try {
    unzipSync(bytes, { filter: file => {
      if (entries.size >= limits.maxArchiveEntries) fail('DOCUMENT_LIMIT_EXCEEDED', 'Office package has too many archive entries');
      if (!safeArchivePath(file.name) || entries.has(file.name)) fail('DOCUMENT_MALFORMED', 'Office package contains an unsafe or duplicate path');
      if (!Number.isSafeInteger(file.size) || !Number.isSafeInteger(file.originalSize) || file.size < 0 || file.originalSize < 0) {
        fail('DOCUMENT_MALFORMED', 'Office package contains invalid entry sizes');
      }
      totalCompressed += file.size;
      totalExpanded += file.originalSize;
      if (!Number.isSafeInteger(totalCompressed) || totalCompressed > limits.maxBytes ||
          !Number.isSafeInteger(totalExpanded) || totalExpanded > limits.maxArchiveBytes) {
        fail('DOCUMENT_LIMIT_EXCEEDED', 'Office package exceeds safe archive size limits');
      }
      entries.set(file.name, { compressedBytes: file.size, expandedBytes: file.originalSize });
      return false;
    } });
    if (entries.size === 0) fail('DOCUMENT_MALFORMED', 'Office package is empty');
    return entries;
  } catch (error) {
    if (error instanceof DocumentIntelligenceError) throw error;
    fail('DOCUMENT_MALFORMED', 'Office package is malformed or uses an unsupported compression method');
  }
}

/** Inflate only already-inspected, relationship-validated package parts. */
function readOfficeArchiveParts(
  bytes: Uint8Array,
  limits: DocumentParserLimits,
  inspected: OfficeArchiveMetadata,
  selectedNames: string[]
): Record<string, Uint8Array> {
  const selected = new Set(selectedNames);
  for (const name of selected) {
    const entry = inspected.get(name);
    if (!entry) fail('DOCUMENT_MALFORMED', 'Office package is missing a required content part');
    if (entry.compressedBytes > limits.maxBytes || entry.expandedBytes > limits.maxArchiveFileBytes) {
      fail('DOCUMENT_LIMIT_EXCEEDED', 'Office package part exceeds safe size limits');
    }
  }
  try {
    return unzipSync(bytes, { filter: file => {
      const entry = inspected.get(file.name);
      if (!entry || entry.compressedBytes !== file.size || entry.expandedBytes !== file.originalSize) {
        fail('DOCUMENT_MALFORMED', 'Office package changed while it was being parsed');
      }
      return selected.has(file.name);
    } });
  } catch (error) {
    if (error instanceof DocumentIntelligenceError) throw error;
    fail('DOCUMENT_MALFORMED', 'Office package is malformed or uses an unsupported compression method');
  }
}

function packageTarget(base: string, target: string, expectedPrefix: string): string {
  if (!target || target.length > 512 || /^(?:[a-z]+:|\\\\|\/\/)/i.test(target) || target.includes('\\') || target.includes('\0')) {
    fail('DOCUMENT_MALFORMED', 'Office package relationship is invalid');
  }
  const resolved = target.startsWith('/')
    ? posixPath.normalize(target.slice(1))
    : posixPath.normalize(posixPath.join(posixPath.dirname(base), target));
  if (resolved === '..' || resolved.startsWith('../') || !resolved.startsWith(expectedPrefix)) fail('DOCUMENT_MALFORMED', 'Office package relationship escapes its expected directory');
  return resolved;
}

function requiredArchiveFile(archive: Record<string, Uint8Array>, name: string): Uint8Array {
  const value = Object.hasOwn(archive, name) ? archive[name] : undefined;
  if (!value) fail('DOCUMENT_MALFORMED', 'Office package is missing a required content part');
  return value;
}

function addBoundedUnit(units: Unit[], unit: Unit, limits: DocumentParserLimits, currentCharacters: { value: number }): void {
  if (!unit.text.trim()) return;
  currentCharacters.value += unit.text.length;
  if (units.length + 1 > limits.maxStructuredNodes || currentCharacters.value > limits.maxExtractedCharacters) {
    fail('DOCUMENT_LIMIT_EXCEEDED', 'Extracted document text exceeds the parser limit');
  }
  units.push(unit);
}

function docxUnits(bytes: Uint8Array, limits: DocumentParserLimits): Unit[] {
  const inspected = inspectOfficeArchive(bytes, limits);
  const archive = readOfficeArchiveParts(bytes, limits, inspected, ['word/document.xml']);
  const document = xmlDocument(requiredArchiveFile(archive, 'word/document.xml'), limits);
  const body = findElements(document, 'w:body', limits.maxStructuredNodes)[0];
  if (!body) fail('DOCUMENT_MALFORMED', 'Word document body is missing');
  const units: Unit[] = [];
  const size = { value: 0 };
  let paragraph = 0;
  let table = 0;
  for (const child of childElements(body)) {
    const name = elementName(child);
    if (name === 'w:p') {
      paragraph++;
      addBoundedUnit(units, { text: xmlText(child), reference: { kind: 'paragraph', paragraph } }, limits, size);
    } else if (name === 'w:tbl') {
      table++;
      const rows = directElements(child, 'w:tr');
      if (rows.length > limits.maxRows) fail('DOCUMENT_LIMIT_EXCEEDED', 'Word table has too many rows');
      for (const [rowIndex, row] of rows.entries()) {
        const cells = directElements(row, 'w:tc');
        if (cells.length > limits.maxColumns) fail('DOCUMENT_LIMIT_EXCEEDED', 'Word table has too many columns');
        for (const [columnIndex, cell] of cells.entries()) {
          const text = xmlText(cell).trim();
          addBoundedUnit(units, {
            text,
            reference: { kind: 'cell', table, row: rowIndex + 1, column: columnIndex + 1, address: `T${table}R${rowIndex + 1}C${columnIndex + 1}` }
          }, limits, size);
        }
      }
    }
  }
  return units;
}

function relationshipTargets(xml: unknown, limits: DocumentParserLimits): Map<string, { target: string; external: boolean }> {
  const relations = findElements(xml, 'Relationship', limits.maxStructuredNodes);
  const result = new Map<string, { target: string; external: boolean }>();
  for (const relation of relations) {
    const id = attribute(relation, 'Id');
    const target = attribute(relation, 'Target');
    if (!id || !target || result.has(id)) fail('DOCUMENT_MALFORMED', 'Office package relationship is invalid');
    result.set(id, { target, external: attribute(relation, 'TargetMode')?.toLowerCase() === 'external' });
  }
  return result;
}

function cellColumnNumber(address: string): number | undefined {
  const match = /^([A-Z]{1,3})([1-9]\d*)$/i.exec(address);
  if (!match) return undefined;
  let value = 0;
  for (const character of match[1]!.toUpperCase()) value = value * 26 + character.charCodeAt(0) - 64;
  return value;
}

function xlsxCellText(cell: XmlNode, sharedStrings: string[]): string | undefined {
  const type = attribute(cell, 't');
  if (type === 'e') return undefined;
  if (type === 'inlineStr') {
    const inline = directElements(cell, 'is')[0];
    return inline ? xmlText(inline) : '';
  }
  const valueNode = directElements(cell, 'v')[0];
  if (!valueNode) {
    // Exported formulas may have no cached result until a spreadsheet opens
    // the workbook. Extract the expression as text without evaluating it.
    const formula = directElements(cell, 'f')[0];
    const expression = formula ? xmlText(formula).trim() : '';
    return expression ? '=' + expression : undefined;
  }
  const value = xmlText(valueNode);
  if (type === 's') {
    const index = Number(value);
    if (!Number.isInteger(index) || index < 0 || index >= sharedStrings.length) fail('DOCUMENT_MALFORMED', 'Spreadsheet shared-string index is invalid');
    return sharedStrings[index];
  }
  if (type === 'b') return value === '1' ? 'TRUE' : value === '0' ? 'FALSE' : fail('DOCUMENT_MALFORMED', 'Spreadsheet boolean value is invalid');
  return value;
}

function xlsxUnits(bytes: Uint8Array, limits: DocumentParserLimits): Unit[] {
  const inspected = inspectOfficeArchive(bytes, limits);
  const coreParts = ['xl/workbook.xml', 'xl/_rels/workbook.xml.rels'];
  if (inspected.has('xl/sharedStrings.xml')) coreParts.push('xl/sharedStrings.xml');
  const core = readOfficeArchiveParts(bytes, limits, inspected, coreParts);
  const workbook = xmlDocument(requiredArchiveFile(core, 'xl/workbook.xml'), limits);
  const relationships = relationshipTargets(xmlDocument(requiredArchiveFile(core, 'xl/_rels/workbook.xml.rels'), limits), limits);
  const sharedStringsFile = Object.hasOwn(core, 'xl/sharedStrings.xml') ? core['xl/sharedStrings.xml'] : undefined;
  const sharedStrings = sharedStringsFile
    ? findElements(xmlDocument(sharedStringsFile, limits), 'si', limits.maxStructuredNodes).map(item => xmlText(item))
    : [];
  if (sharedStrings.length > limits.maxStructuredNodes) fail('DOCUMENT_LIMIT_EXCEEDED', 'Spreadsheet has too many shared strings');
  const sheets = findElements(workbook, 'sheet', limits.maxStructuredNodes);
  if (!sheets.length) fail('DOCUMENT_MALFORMED', 'Spreadsheet contains no worksheets');
  let totalRows = 0;
  let totalCells = 0;
  const units: Unit[] = [];
  const size = { value: 0 };
  const sheetParts: Array<{ name: string; path: string }> = [];
  for (const sheet of sheets) {
    const name = attribute(sheet, 'name');
    const relationId = attribute(sheet, 'r:id');
    if (!name || name.length > 128 || !relationId) fail('DOCUMENT_MALFORMED', 'Spreadsheet worksheet metadata is invalid');
    const relation = relationships.get(relationId);
    if (!relation || relation.external) fail('DOCUMENT_MALFORMED', 'Spreadsheet external worksheet relationships are not supported');
    const sheetPath = packageTarget('xl/workbook.xml', relation.target, 'xl/worksheets/');
    if (!/^xl\/worksheets\/sheet\d+\.xml$/.test(sheetPath)) fail('DOCUMENT_MALFORMED', 'Spreadsheet worksheet target is invalid');
    if (!inspected.has(sheetPath)) fail('DOCUMENT_MALFORMED', 'Spreadsheet worksheet content part is missing');
    sheetParts.push({ name, path: sheetPath });
  }
  const worksheetParts = readOfficeArchiveParts(bytes, limits, inspected, [...new Set(sheetParts.map(sheet => sheet.path))]);
  for (const { name, path: sheetPath } of sheetParts) {
    const worksheet = xmlDocument(requiredArchiveFile(worksheetParts, sheetPath), limits);
    const rowNodes = findElements(worksheet, 'row', limits.maxStructuredNodes);
    totalRows += rowNodes.length;
    if (totalRows > limits.maxRows) fail('DOCUMENT_LIMIT_EXCEEDED', 'Spreadsheet has too many rows');
    const parsedRows: Array<{ row: number; cells: Array<{ row: number; column: number; address: string; value: string }> }> = [];
    let previousRow = 0;
    for (const rowNode of rowNodes) {
      const rowNumber = Number(attribute(rowNode, 'r') ?? String(previousRow + 1));
      if (!Number.isSafeInteger(rowNumber) || rowNumber < 1 || rowNumber <= previousRow || rowNumber > limits.maxRows) fail('DOCUMENT_MALFORMED', 'Spreadsheet row reference is invalid');
      previousRow = rowNumber;
      const parsedCells: Array<{ row: number; column: number; address: string; value: string }> = [];
      for (const cell of directElements(rowNode, 'c')) {
        totalCells++;
        if (totalCells > limits.maxStructuredNodes) fail('DOCUMENT_LIMIT_EXCEEDED', 'Spreadsheet has too many cells');
        const address = attribute(cell, 'r');
        const column = address ? cellColumnNumber(address) : undefined;
        const addressRow = address ? Number(/\d+$/.exec(address)?.[0]) : undefined;
        if (!address || !column || column > limits.maxColumns || addressRow !== rowNumber) fail('DOCUMENT_MALFORMED', 'Spreadsheet cell address is invalid');
        const value = xlsxCellText(cell, sharedStrings);
        if (value !== undefined) parsedCells.push({ row: rowNumber, column, address, value });
      }
      parsedRows.push({ row: rowNumber, cells: parsedCells });
    }
    const firstRow = parsedRows[0]?.row;
    const headers = new Map<number, string>();
    for (const cell of parsedRows[0]?.cells ?? []) headers.set(cell.column, cell.value);
    for (const row of parsedRows) {
      for (const cell of row.cells) {
        const header = firstRow !== undefined && row.row > firstRow ? headers.get(cell.column) : undefined;
        const label = header ? `${header}: ` : '';
        addBoundedUnit(units, {
          text: `${name}!${cell.address} ${label}${cell.value}`,
          reference: { kind: 'cell', sheet: name, row: cell.row, column: cell.column, address: cell.address, ...(header ? { header: header.slice(0, 300) } : {}) }
        }, limits, size);
      }
    }
  }
  return units;
}

function pptxUnits(bytes: Uint8Array, limits: DocumentParserLimits): Unit[] {
  const inspected = inspectOfficeArchive(bytes, limits);
  const core = readOfficeArchiveParts(bytes, limits, inspected, ['ppt/presentation.xml', 'ppt/_rels/presentation.xml.rels']);
  const presentation = xmlDocument(requiredArchiveFile(core, 'ppt/presentation.xml'), limits);
  const relationships = relationshipTargets(xmlDocument(requiredArchiveFile(core, 'ppt/_rels/presentation.xml.rels'), limits), limits);
  const slideIds = findElements(presentation, 'p:sldId', limits.maxSlides);
  if (!slideIds.length) fail('DOCUMENT_MALFORMED', 'Presentation contains no slides');
  if (slideIds.length > limits.maxSlides) fail('DOCUMENT_LIMIT_EXCEEDED', 'Presentation has too many slides');
  const slideParts: string[] = [];
  for (const [index, slideId] of slideIds.entries()) {
    const relationId = attribute(slideId, 'r:id');
    const relation = relationId ? relationships.get(relationId) : undefined;
    if (!relation || relation.external) fail('DOCUMENT_MALFORMED', 'Presentation external slide relationships are not supported');
    const slidePath = packageTarget('ppt/presentation.xml', relation.target, 'ppt/slides/');
    if (!/^ppt\/slides\/slide\d+\.xml$/.test(slidePath)) fail('DOCUMENT_MALFORMED', 'Presentation slide target is invalid');
    if (!inspected.has(slidePath)) fail('DOCUMENT_MALFORMED', 'Presentation slide content part is missing');
    slideParts.push(slidePath);
  }
  const slideXml = readOfficeArchiveParts(bytes, limits, inspected, [...new Set(slideParts)]);
  const units: Unit[] = [];
  const size = { value: 0 };
  for (const [index, slidePath] of slideParts.entries()) {
    const slide = xmlDocument(requiredArchiveFile(slideXml, slidePath), limits);
    for (const paragraph of findElements(slide, 'a:p', limits.maxStructuredNodes)) {
      addBoundedUnit(units, { text: xmlText(paragraph), reference: { kind: 'slide', slide: index + 1 } }, limits, size);
    }
  }
  return units;
}

type ImageDimensions = { width: number; height: number };

function imageDimensions(bytes: Uint8Array, limits: DocumentParserLimits): ImageDimensions {
  let dimensions: ImageDimensions | undefined;
  const pngSignature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (bytes.length >= 24 && pngSignature.every((value, index) => bytes[index] === value) &&
      String.fromCharCode(...bytes.subarray(12, 16)) === 'IHDR') {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    dimensions = { width: view.getUint32(16), height: view.getUint32(20) };
  } else if (bytes.length >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8) {
    let index = 2;
    while (index < bytes.length) {
      if (bytes[index] !== 0xff) fail('DOCUMENT_MALFORMED', 'Image markers are malformed');
      while (bytes[index] === 0xff) index++;
      const marker = bytes[index++];
      if (marker === undefined || marker === 0x00) fail('DOCUMENT_MALFORMED', 'Image markers are malformed');
      if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
      if (marker === 0xd9 || marker === 0xda) break;
      if (index + 2 > bytes.length) fail('DOCUMENT_MALFORMED', 'Image segment is truncated');
      const segmentLength = (bytes[index]! << 8) | bytes[index + 1]!;
      if (segmentLength < 2 || index + segmentLength > bytes.length) fail('DOCUMENT_MALFORMED', 'Image segment is truncated');
      const isFrame = (marker >= 0xc0 && marker <= 0xc3) || (marker >= 0xc5 && marker <= 0xc7) ||
        (marker >= 0xc9 && marker <= 0xcb) || (marker >= 0xcd && marker <= 0xcf);
      if (isFrame) {
        if (segmentLength < 7) fail('DOCUMENT_MALFORMED', 'Image dimensions are malformed');
        dimensions = {
          height: (bytes[index + 3]! << 8) | bytes[index + 4]!,
          width: (bytes[index + 5]! << 8) | bytes[index + 6]!
        };
        break;
      }
      index += segmentLength;
    }
  }
  if (!dimensions || !Number.isSafeInteger(dimensions.width) || !Number.isSafeInteger(dimensions.height) ||
      dimensions.width < 1 || dimensions.height < 1) fail('DOCUMENT_MALFORMED', 'Only valid PNG and JPEG image content can be parsed');
  if (dimensions.width > limits.maxOcrDimension || dimensions.height > limits.maxOcrDimension ||
      dimensions.width * dimensions.height > limits.maxOcrPixels) {
    fail('DOCUMENT_LIMIT_EXCEEDED', 'Image dimensions exceed the OCR processing limit');
  }
  return dimensions;
}

function ocrExecutable(): string {
  const configured = process.env.ECHA_TESSERACT_PATH;
  const candidates = configured
    ? [configured]
    : process.platform === 'win32'
      ? [
          join(process.env.ProgramFiles ?? 'C:\\Program Files', 'Tesseract-OCR', 'tesseract.exe'),
          join(process.env['ProgramFiles(x86)'] ?? 'C:\\Program Files (x86)', 'Tesseract-OCR', 'tesseract.exe')
        ]
      : ['/usr/bin/tesseract', '/usr/local/bin/tesseract', '/opt/homebrew/bin/tesseract', '/opt/local/bin/tesseract'];
  for (const candidate of candidates) {
    if (!isAbsolute(candidate)) continue;
    try {
      const resolved = realpathSync(candidate);
      if (statSync(resolved).isFile()) return resolved;
    } catch { /* continue to the next known local installation */ }
  }
  fail('DOCUMENT_OCR_UNAVAILABLE', 'Local Tesseract OCR is not installed or configured');
}

function ocrProcessEnvironment(): NodeJS.ProcessEnv {
  const environment: NodeJS.ProcessEnv = {};
  const allowed = process.platform === 'win32'
    ? ['SystemRoot', 'WINDIR', 'TEMP', 'TMP']
    : ['HOME', 'TMPDIR', 'LANG', 'LC_ALL'];
  for (const key of allowed) {
    const value = process.env[key];
    if (value && value.length <= 4_096) environment[key] = value;
  }
  return environment;
}

function runLocalOcr(image: Uint8Array, limits: DocumentParserLimits, timeoutMs = limits.ocrTimeoutMs, signal?: AbortSignal): Promise<string> {
  signal?.throwIfAborted();
  const executable = ocrExecutable();
  const args = ['stdin', 'stdout', '-l', 'eng', '--psm', '6'];
  const tessdataPath = process.env.ECHA_TESSDATA_PATH;
  if (tessdataPath) {
    if (!isAbsolute(tessdataPath) || tessdataPath.length > 4_096) {
      fail('DOCUMENT_OCR_UNAVAILABLE', 'The configured local OCR data path is invalid');
    }
    args.push('--tessdata-dir', tessdataPath);
  }
  const maxOutputBytes = Math.min(4_000_000, limits.maxExtractedCharacters * 4);
  return new Promise((resolve, reject) => {
    let child: ReturnType<typeof spawn>;
    try {
      child = spawn(executable, args, {
        cwd: tmpdir(),
        env: ocrProcessEnvironment(),
        shell: false,
        windowsHide: true,
        stdio: ['pipe', 'pipe', 'ignore']
      });
    } catch {
      reject(new DocumentIntelligenceError('DOCUMENT_OCR_UNAVAILABLE', 'Local OCR could not be started'));
      return;
    }
    let settled = false;
    let outputBytes = 0;
    const output: Buffer[] = [];
    const finish = (error?: Error, text?: string) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      if (error) reject(error);
      else resolve(text ?? '');
    };
    const onAbort = () => {
      child.kill();
      const reason = signal?.reason;
      finish(reason instanceof Error ? reason : new DOMException('The document parse was cancelled', 'AbortError'));
    };
    const timer = setTimeout(() => {
      child.kill();
      finish(new DocumentIntelligenceError('DOCUMENT_LIMIT_EXCEEDED', 'Local OCR exceeded its time limit'));
    }, timeoutMs);
    const stdout = child.stdout;
    const stdin = child.stdin;
    if (!stdout || !stdin) {
      child.kill();
      finish(new DocumentIntelligenceError('DOCUMENT_OCR_UNAVAILABLE', 'Local OCR could not be started'));
      return;
    }
    signal?.addEventListener('abort', onAbort, { once: true });
    if (signal?.aborted) { onAbort(); return; }
    stdout.on('data', (chunk: Buffer) => {
      outputBytes += chunk.byteLength;
      if (outputBytes > maxOutputBytes) {
        child.kill();
        finish(new DocumentIntelligenceError('DOCUMENT_LIMIT_EXCEEDED', 'Local OCR output exceeds the parser limit'));
      } else output.push(chunk);
    });
    child.once('error', () => finish(new DocumentIntelligenceError('DOCUMENT_OCR_UNAVAILABLE', 'Local OCR could not be started')));
    child.once('close', code => {
      if (code !== 0) finish(new DocumentIntelligenceError('DOCUMENT_OCR_UNAVAILABLE', 'Local OCR could not process the supplied image'));
      else finish(undefined, Buffer.concat(output).toString('utf8').replaceAll('\f', '\n').replace(/\s+/g, ' ').trim());
    });
    stdin.once('error', () => {
      if (!settled) finish(new DocumentIntelligenceError('DOCUMENT_OCR_UNAVAILABLE', 'Local OCR input could not be sent'));
    });
    stdin.end(image);
  });
}

async function renderPdfPage(page: Awaited<ReturnType<Awaited<ReturnType<typeof getDocument>['promise']>['getPage']>>, limits: DocumentParserLimits, signal?: AbortSignal): Promise<Uint8Array> {
  try {
    signal?.throwIfAborted();
    const base = page.getViewport({ scale: 1 });
    if (!Number.isFinite(base.width) || !Number.isFinite(base.height) || base.width <= 0 || base.height <= 0) {
      fail('DOCUMENT_MALFORMED', 'PDF page dimensions are malformed');
    }
    const scale = Math.min(2, Math.sqrt(limits.maxOcrPixels / (base.width * base.height)), limits.maxOcrDimension / base.width, limits.maxOcrDimension / base.height);
    if (!Number.isFinite(scale) || scale < 0.25) fail('DOCUMENT_LIMIT_EXCEEDED', 'PDF page dimensions exceed the OCR rendering limit');
    const viewport = page.getViewport({ scale });
    const width = Math.ceil(viewport.width);
    const height = Math.ceil(viewport.height);
    if (width * height > limits.maxOcrPixels || width > limits.maxOcrDimension || height > limits.maxOcrDimension) {
      fail('DOCUMENT_LIMIT_EXCEEDED', 'PDF page dimensions exceed the OCR rendering limit');
    }
    const { createCanvas } = await import('@napi-rs/canvas');
    const canvas = createCanvas(width, height);
    const context = canvas.getContext('2d');
    const renderTask = page.render({
      canvas: canvas as unknown as HTMLCanvasElement,
      canvasContext: context as unknown as CanvasRenderingContext2D,
      viewport,
      background: '#ffffff'
    });
    const cancelRender = () => renderTask.cancel();
    signal?.addEventListener('abort', cancelRender, { once: true });
    if (signal?.aborted) cancelRender();
    try { await renderTask.promise; }
    finally { signal?.removeEventListener('abort', cancelRender); }
    return new Uint8Array(canvas.toBuffer('image/png'));
  } catch (error) {
    if (signal?.aborted) signal.throwIfAborted();
    if (error instanceof DocumentIntelligenceError) throw error;
    fail('DOCUMENT_OCR_UNAVAILABLE', 'Local PDF page rendering is unavailable');
  }
}

async function pdfUnits(bytes: Uint8Array, limits: DocumentParserLimits, signal?: AbortSignal): Promise<Unit[]> {
  let loadingTask: ReturnType<typeof getDocument> | undefined;
  const cancelLoading = () => { void loadingTask?.destroy().catch(() => {}); };
  signal?.addEventListener('abort', cancelLoading, { once: true });
  const units: Unit[] = [];
  const size = { value: 0 };
  try {
    signal?.throwIfAborted();
    const prefix = new TextDecoder().decode(bytes.subarray(0, Math.min(bytes.length, 1_024)));
    if (!prefix.includes('%PDF-')) fail('DOCUMENT_MALFORMED', 'PDF signature is missing');
    loadingTask = getDocument({
      data: Uint8Array.from(bytes),
      disableAutoFetch: true,
      disableRange: true,
      disableStream: true,
      disableFontFace: true,
      enableXfa: false,
      isImageDecoderSupported: false,
      isOffscreenCanvasSupported: false,
      maxImageSize: limits.maxOcrPixels,
      canvasMaxAreaInBytes: limits.maxOcrPixels * 4,
      useSystemFonts: false,
      useWasm: false,
      useWorkerFetch: false,
      verbosity: 0
    });
    if (signal?.aborted) cancelLoading();
    const pdf = await loadingTask.promise;
    signal?.throwIfAborted();
    if (!Number.isInteger(pdf.numPages) || pdf.numPages < 1) fail('DOCUMENT_MALFORMED', 'PDF has no pages');
    if (pdf.numPages > limits.maxPdfPages) fail('DOCUMENT_LIMIT_EXCEEDED', 'PDF has too many pages');
    let ocrPages = 0;
    const ocrDeadline = Date.now() + limits.ocrTimeoutMs;
    const imageOperators = new Set<number>([
      OPS.paintImageMaskXObject, OPS.paintImageMaskXObjectGroup, OPS.paintImageXObject,
      OPS.paintImageXObjectRepeat, OPS.paintInlineImageXObject, OPS.paintInlineImageXObjectGroup,
      OPS.paintImageMaskXObjectRepeat, OPS.paintSolidColorImageMask
    ]);
    for (let number = 1; number <= pdf.numPages; number++) {
      signal?.throwIfAborted();
      const page = await pdf.getPage(number);
      try {
        signal?.throwIfAborted();
        const content = await page.getTextContent({ includeMarkedContent: false });
        const text = content.items.map(item => 'str' in item && typeof item.str === 'string' ? item.str : '').filter(Boolean).join(' ').replace(/\s+/g, ' ').trim();
        if (text) {
          addBoundedUnit(units, { text, reference: { kind: 'page', page: number } }, limits, size);
          continue;
        }
        const operators = await page.getOperatorList();
        if (!operators.fnArray.some(operator => imageOperators.has(operator))) continue;
        if (++ocrPages > limits.maxOcrPages) fail('DOCUMENT_LIMIT_EXCEEDED', 'PDF contains too many image-only pages for local OCR');
        const raster = await renderPdfPage(page, limits, signal);
        const remainingOcrTime = ocrDeadline - Date.now();
        if (remainingOcrTime <= 0) fail('DOCUMENT_LIMIT_EXCEEDED', 'Local OCR exceeded its time limit');
        const recognized = await runLocalOcr(raster, limits, remainingOcrTime, signal);
        addBoundedUnit(units, { text: recognized, reference: { kind: 'page', page: number } }, limits, size);
      } finally { page.cleanup(); }
    }
    return units;
  } catch (error) {
    if (signal?.aborted) signal.throwIfAborted();
    if (error instanceof DocumentIntelligenceError) throw error;
    return fail('DOCUMENT_MALFORMED', 'PDF structure could not be safely parsed');
  } finally {
    signal?.removeEventListener('abort', cancelLoading);
    await loadingTask?.destroy().catch(() => {});
  }
}

/** Parse supported local text and office formats into bounded, reference-preserving chunks. */
export async function parseDocument(input: ParseDocumentInput, overrideLimits: Partial<DocumentParserLimits> = {}, signal?: AbortSignal): Promise<ParsedDocument> {
  signal?.throwIfAborted();
  const limits = resolveLimits(overrideLimits);
  const name = safeName(input.name);
  if (!(input.bytes instanceof Uint8Array)) fail('DOCUMENT_MALFORMED', 'Document content must be bytes');
  if (input.bytes.byteLength > limits.maxBytes) fail('DOCUMENT_LIMIT_EXCEEDED', 'Document exceeds the byte limit');
  const format = formatFor(name);
  const bytes = Uint8Array.from(input.bytes);
  let units: Unit[];
  if (format === 'pdf') units = await pdfUnits(bytes, limits, signal);
  else if (format === 'docx') units = docxUnits(bytes, limits);
  else if (format === 'xlsx') units = xlsxUnits(bytes, limits);
  else if (format === 'pptx') units = pptxUnits(bytes, limits);
  else if (format === 'image') {
    imageDimensions(bytes, limits);
    const text = await runLocalOcr(bytes, limits, limits.ocrTimeoutMs, signal);
    units = text ? [{ text, reference: { kind: 'image', image: 1 } }] : [];
  }
  else {
    const text = decodeUtf8(bytes);
    if (format === 'markdown') units = markdownUnits(text, limits.maxStructuredNodes);
    else if (format === 'html') units = htmlUnits(text, limits);
    else if (format === 'json') units = jsonUnits(text, limits);
    else if (format === 'xml') units = xmlUnits(text, limits);
    else if (format === 'csv' || format === 'tsv') units = delimitedUnits(text, format === 'csv' ? ',' : '\t', limits);
    else units = lineUnits(text, limits.maxStructuredNodes);
  }
  signal?.throwIfAborted();
  return { name, format, byteLength: input.bytes.byteLength, chunks: chunkUnits(units, limits) };
}
