import PDFDocument from 'pdfkit';
import { marked, type Token, type Tokens } from 'marked';
import { createRequire } from 'node:module';

export type ArtifactPdfErrorCode =
  | 'ARTIFACT_PDF_SOURCE_TOO_LARGE'
  | 'ARTIFACT_PDF_OUTPUT_TOO_LARGE'
  | 'ARTIFACT_PDF_PAGE_LIMIT'
  | 'ARTIFACT_PDF_TOO_COMPLEX'
  | 'ARTIFACT_PDF_MARKDOWN_INVALID'
  | 'ARTIFACT_PDF_FONT_UNAVAILABLE'
  | 'ARTIFACT_PDF_CANCELLED';

export class ArtifactPdfError extends Error {
  constructor(readonly code: ArtifactPdfErrorCode, message: string) {
    super(message);
    this.name = 'ArtifactPdfError';
  }
}

export type RenderMarkdownPdfOptions = { signal?: AbortSignal };

const MAX_SOURCE_BYTES = 256_000;
const MAX_OUTPUT_BYTES = 8 * 1024 * 1024;
const MAX_PAGES = 100;
const MAX_TOKENS = 8_000;
const MAX_NESTING = 24;
const YIELD_EVERY = 64;
const PAGE_MARGIN = 52;
const require = createRequire(import.meta.url);

const FONT_PATHS = {
  regular: require.resolve('@fontsource/noto-sans/files/noto-sans-latin-400-normal.woff'),
  bold: require.resolve('@fontsource/noto-sans/files/noto-sans-latin-700-normal.woff'),
  extended: require.resolve('@fontsource/noto-sans/files/noto-sans-latin-ext-400-normal.woff'),
  extendedBold: require.resolve('@fontsource/noto-sans/files/noto-sans-latin-ext-700-normal.woff'),
  devanagari: require.resolve('@fontsource/noto-sans-devanagari/files/noto-sans-devanagari-devanagari-400-normal.woff'),
  devanagariBold: require.resolve('@fontsource/noto-sans-devanagari/files/noto-sans-devanagari-devanagari-700-normal.woff'),
} as const;

type PdfDocument = InstanceType<typeof PDFDocument>;
type RenderContext = { indent: number; structure: PDFKit.PDFStructureElement };
type SemanticTag = 'P' | 'H1' | 'H2' | 'H3' | 'H4' | 'H5' | 'H6' | 'Code';

function cancelled(): ArtifactPdfError {
  return new ArtifactPdfError('ARTIFACT_PDF_CANCELLED', 'PDF export was cancelled.');
}

function checkCancelled(signal?: AbortSignal): void {
  if (signal?.aborted) throw cancelled();
}

function safeText(value: string): string {
  return value
    .replace(/\r\n?/g, '\n')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, ' ')
    .replace(/\t/g, '    ');
}

function inlineText(tokens: Token[], depth = 0): string {
  if (depth > MAX_NESTING) return '';
  let output = '';
  for (const token of tokens) {
    switch (token.type) {
      case 'text':
        output += token.tokens ? inlineText(token.tokens, depth + 1) : token.text;
        break;
      case 'escape':
      case 'codespan':
        output += token.text;
        break;
      case 'strong':
      case 'em':
      case 'del':
      case 'link':
        // Keep visible link labels while deliberately dropping destinations.
        output += inlineText(Array.isArray(token.tokens) ? token.tokens : [], depth + 1);
        break;
      case 'image':
        // Keep accessible alt text; never fetch or embed remote images.
        output += Array.isArray(token.tokens) && token.tokens.length > 0 ? inlineText(token.tokens, depth + 1) : token.text;
        break;
      case 'br':
        output += '\n';
        break;
      case 'checkbox':
        output += token.checked ? '[x] ' : '[ ] ';
        break;
      case 'html':
      case 'def':
        // Raw HTML and reference definitions are untrusted and omitted.
        break;
      default:
        // Unknown inline token types fail closed. No markup or destination is
        // passed to PDFKit as an annotation or executable document feature.
        break;
    }
  }
  return safeText(output);
}

function tokenChildren(token: Token): Token[] {
  const children: Token[] = [];
  if ('tokens' in token && Array.isArray(token.tokens)) children.push(...token.tokens);
  if (isListToken(token)) {
    for (const item of token.items) children.push(...item.tokens);
  } else if (isTableToken(token)) {
    for (const cell of token.header) children.push(...cell.tokens);
    for (const row of token.rows) for (const cell of row) children.push(...cell.tokens);
  }
  return children;
}

function isListToken(token: Token): token is Tokens.List {
  return token.type === 'list' && 'items' in token && Array.isArray(token.items);
}

function isTableToken(token: Token): token is Tokens.Table {
  return token.type === 'table' && 'header' in token && Array.isArray(token.header) && 'rows' in token && Array.isArray(token.rows);
}

function enforceTokenBounds(tokens: Token[]): void {
  const pending: Array<{ token: Token; depth: number }> = tokens.map(token => ({ token, depth: 0 }));
  let count = 0;
  while (pending.length > 0) {
    const current = pending.pop()!;
    count += 1;
    if (count > MAX_TOKENS || current.depth > MAX_NESTING) {
      throw new ArtifactPdfError('ARTIFACT_PDF_TOO_COMPLEX', 'Markdown exceeds the PDF export complexity limit.');
    }
    const children = tokenChildren(current.token);
    for (const child of children) pending.push({ token: child, depth: current.depth + 1 });
  }
}

function registerFonts(document: PdfDocument): void {
  try {
    document.registerFont('EchaNoto', FONT_PATHS.regular);
    document.registerFont('EchaNotoBold', FONT_PATHS.bold);
    document.registerFont('EchaNotoExtended', FONT_PATHS.extended);
    document.registerFont('EchaNotoExtendedBold', FONT_PATHS.extendedBold);
    document.registerFont('EchaNotoDevanagari', FONT_PATHS.devanagari);
    document.registerFont('EchaNotoDevanagariBold', FONT_PATHS.devanagariBold);
  } catch {
    throw new ArtifactPdfError('ARTIFACT_PDF_FONT_UNAVAILABLE', 'A required local PDF font could not be loaded.');
  }
}

function fontForCodePoint(codePoint: number, bold: boolean): string {
  if ((codePoint >= 0x0900 && codePoint <= 0x097f) || (codePoint >= 0xa8e0 && codePoint <= 0xa8ff) || (codePoint >= 0x1cd0 && codePoint <= 0x1cff)) {
    return bold ? 'EchaNotoDevanagariBold' : 'EchaNotoDevanagari';
  }
  if ((codePoint >= 0x0100 && codePoint <= 0x024f) || (codePoint >= 0x0300 && codePoint <= 0x036f) || (codePoint >= 0x20a0 && codePoint <= 0x20cf)) {
    return bold ? 'EchaNotoExtendedBold' : 'EchaNotoExtended';
  }
  return bold ? 'EchaNotoBold' : 'EchaNoto';
}

function writeText(document: PdfDocument, value: string, options: {
  size?: number;
  bold?: boolean;
  color?: string;
  indent?: number;
  lineGap?: number;
  paragraphGap?: number;
  continued?: boolean;
} = {}): void {
  const text = safeText(value);
  if (!text) return;
  const codePoints = Array.from(text, character => ({ character, codePoint: character.codePointAt(0)! }));
  const runs: Array<{ font: string; text: string }> = [];
  for (const { character, codePoint } of codePoints) {
    const font = fontForCodePoint(codePoint, options.bold ?? false);
    const last = runs[runs.length - 1];
    if (last?.font === font) last.text += character;
    else runs.push({ font, text: character });
  }
  document.fontSize(options.size ?? 11).fillColor(options.color ?? '#20252b');
  for (let index = 0; index < runs.length; index += 1) {
    const run = runs[index]!;
    document.font(run.font).text(run.text, {
      width: document.page.width - PAGE_MARGIN * 2 - (options.indent ?? 0),
      indent: options.indent ?? 0,
      lineGap: options.lineGap ?? 2,
      paragraphGap: options.paragraphGap ?? 0,
      continued: index < runs.length - 1 || options.continued === true,
    });
  }
}

/** Associate the rendered text with a logical structure element in reading order. */
function writeStructuredText(document: PdfDocument, parent: PDFKit.PDFStructureElement, tag: SemanticTag | 'Lbl' | 'LBody' | 'TH' | 'TD',
  value: string, options: Parameters<typeof writeText>[2] = {}): void {
  if (!safeText(value)) return;
  const content = document.markStructureContent(tag);
  try { writeText(document, value, options); }
  finally { document.endMarkedContent(); }
  parent.add(document.struct(tag, {}, content));
}

function blockText(tokens: Token[]): string {
  return inlineText(tokens).trim();
}

async function renderList(document: PdfDocument, list: Tokens.List, context: RenderContext, depth: number, signal?: AbortSignal): Promise<void> {
  if (depth > MAX_NESTING) throw new ArtifactPdfError('ARTIFACT_PDF_TOO_COMPLEX', 'Markdown nesting exceeds the PDF export limit.');
  let itemCount = 0;
  const listStructure = document.struct('L');
  context.structure.add(listStructure);
  let number = list.start === '' ? 1 : Number(list.start) || 1;
  for (const item of list.items) {
    checkCancelled(signal);
    const prefix = item.task ? (item.checked ? '[x] ' : '[ ] ') : list.ordered ? `${number}. ` : '• ';
    const text = blockText(item.tokens.filter(token => token.type !== 'list' && token.type !== 'checkbox'));
    const itemStructure = document.struct('LI');
    listStructure.add(itemStructure);
    writeStructuredText(document, itemStructure, 'LBody', `${prefix}${text}`, { indent: context.indent + depth * 14, size: 10.5, lineGap: 2 });
    document.moveDown(0.2);
    number += 1;
    itemCount += 1;
    for (const nested of item.tokens) {
      if (isListToken(nested)) await renderList(document, nested, { ...context, structure: itemStructure }, depth + 1, signal);
    }
    if (itemCount % YIELD_EVERY === 0) {
      await new Promise<void>(resolve => setImmediate(resolve));
      checkCancelled(signal);
    }
  }
}

async function renderBlocks(document: PdfDocument, tokens: Token[], context: RenderContext, depth: number, signal?: AbortSignal): Promise<void> {
  if (depth > MAX_NESTING) throw new ArtifactPdfError('ARTIFACT_PDF_TOO_COMPLEX', 'Markdown nesting exceeds the PDF export limit.');
  for (let index = 0; index < tokens.length; index += 1) {
    checkCancelled(signal);
    const token = tokens[index]!;
    switch (token.type) {
      case 'heading': {
        const heading = token as Tokens.Heading;
        const sizes = [0, 22, 18, 15, 13, 11.5, 11];
        document.moveDown(0.25);
        writeStructuredText(document, context.structure, `H${heading.depth}` as SemanticTag, blockText(Array.isArray(heading.tokens) ? heading.tokens : []), { size: sizes[heading.depth] ?? 11, bold: true, color: '#182230', indent: context.indent });
        document.moveDown(0.3);
        break;
      }
      case 'paragraph':
        writeStructuredText(document, context.structure, 'P', blockText(Array.isArray((token as Tokens.Paragraph).tokens) ? (token as Tokens.Paragraph).tokens : []), { indent: context.indent, lineGap: 3, paragraphGap: 2 });
        document.moveDown(0.45);
        break;
      case 'text':
        writeStructuredText(document, context.structure, 'P', token.tokens ? blockText(token.tokens) : token.text.trim(), { indent: context.indent });
        document.moveDown(0.35);
        break;
      case 'code':
        writeStructuredText(document, context.structure, 'Code', token.text, { size: 9, color: '#293548', indent: context.indent + 8, lineGap: 1 });
        document.moveDown(0.65);
        break;
      case 'blockquote':
        await renderBlocks(document, Array.isArray((token as Tokens.Blockquote).tokens) ? (token as Tokens.Blockquote).tokens : [], { ...context, indent: context.indent + 18 }, depth + 1, signal);
        break;
      case 'list':
        if (isListToken(token)) await renderList(document, token, context, 0, signal);
        document.moveDown(0.35);
        break;
      case 'table': {
        const table = token as Tokens.Table;
        const tableStructure = document.struct('Table');
        context.structure.add(tableStructure);
        const writeRow = (cells: Tokens.TableCell[], header: boolean) => {
          const rowStructure = document.struct('TR');
          tableStructure.add(rowStructure);
          for (const [cellIndex, cell] of cells.entries()) {
            // Separators are visual artifacts and are excluded from the reading order.
            if (cellIndex) {
              document.markContent('Artifact', { type: 'Layout' });
              try {
                document.font(header ? 'EchaNotoBold' : 'EchaNoto').fontSize(header ? 9.5 : 9.25)
                  .fillColor(header ? '#182230' : '#20252b').text('  |  ', { continued: true });
              } finally { document.endMarkedContent(); }
            }
            writeStructuredText(document, rowStructure, header ? 'TH' : 'TD', inlineText(cell.tokens).trim(),
              { size: header ? 9.5 : 9.25, bold: header, color: header ? '#182230' : '#20252b', indent: context.indent + (header ? 0 : 4), continued: cellIndex < cells.length - 1 });
          }
        };
        writeRow(table.header, true);
        document.moveDown(0.2);
        for (const row of table.rows) {
          checkCancelled(signal);
          writeRow(row, false);
          document.moveDown(0.2);
        }
        document.moveDown(0.5);
        break;
      }
      case 'hr': {
        const y = document.y + 4;
        document.markContent('Artifact', { type: 'Layout' });
        try { document.moveTo(PAGE_MARGIN, y).lineTo(document.page.width - PAGE_MARGIN, y).strokeColor('#cbd5e1').lineWidth(0.8).stroke(); }
        finally { document.endMarkedContent(); }
        document.moveDown(0.8);
        break;
      }
      case 'space':
      case 'def':
      case 'html':
        // Blank lines are represented by layout spacing; raw HTML is omitted.
        break;
      default:
        // Unsupported block types fail closed without emitting source markup.
        break;
    }
    if ((index + 1) % YIELD_EVERY === 0) {
      await new Promise<void>(resolve => setImmediate(resolve));
      checkCancelled(signal);
    }
  }
}

function collectPdf(document: PdfDocument, signal?: AbortSignal): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    let settled = false;
    let ended = false;
    const cleanup = () => signal?.removeEventListener('abort', onAbort);
    const fail = (error: Error) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(error);
    };
    const onAbort = () => {
      fail(cancelled());
      document.destroy();
    };
    signal?.addEventListener('abort', onAbort, { once: true });
    document.on('data', (chunk: Buffer | Uint8Array) => {
      if (settled) return;
      const bytes = Buffer.from(chunk);
      size += bytes.byteLength;
      if (size > MAX_OUTPUT_BYTES) {
        fail(new ArtifactPdfError('ARTIFACT_PDF_OUTPUT_TOO_LARGE', 'Generated PDF exceeds the output size limit.'));
        document.destroy();
        return;
      }
      chunks.push(bytes);
    });
    document.once('error', error => fail(error instanceof Error ? error : new Error('PDF rendering failed.')));
    document.once('end', () => {
      ended = true;
      if (settled) return;
      settled = true;
      cleanup();
      resolve(Buffer.concat(chunks, size));
    });
    document.once('close', () => {
      if (!ended && !settled) fail(new Error('PDF rendering closed before completion.'));
    });
    if (signal?.aborted) onAbort();
  });
}

/**
 * Render a bounded, immutable Markdown revision to a self-contained PDF.
 * Markdown destinations and raw HTML are intentionally not emitted, fetched,
 * executed or converted into PDF actions. The output contains logical structure
 * tags, but PDF/UA conformance has not been independently validated.
 */
export async function renderMarkdownPdf(markdown: string, options: RenderMarkdownPdfOptions = {}): Promise<Buffer> {
  checkCancelled(options.signal);
  if (Buffer.byteLength(markdown, 'utf8') > MAX_SOURCE_BYTES) {
    throw new ArtifactPdfError('ARTIFACT_PDF_SOURCE_TOO_LARGE', 'Markdown source exceeds the PDF export size limit.');
  }

  let tokens: Token[];
  try {
    tokens = marked.lexer(markdown) as Token[];
  } catch {
    throw new ArtifactPdfError('ARTIFACT_PDF_MARKDOWN_INVALID', 'Markdown could not be parsed for PDF export.');
  }
  enforceTokenBounds(tokens);
  checkCancelled(options.signal);

  let document: PdfDocument;
  try {
    document = new PDFDocument({
      autoFirstPage: true,
      compress: true,
      pdfVersion: '1.7',
      tagged: true,
      lang: 'en',
      displayTitle: true,
      margin: PAGE_MARGIN,
      size: 'A4',
      info: { Title: 'ECHA artifact export', Creator: 'ECHA' },
    });
  } catch {
    throw new ArtifactPdfError('ARTIFACT_PDF_FONT_UNAVAILABLE', 'PDF export could not initialize its local renderer.');
  }
  registerFonts(document);

  let pageCount = 1;
  const outputPromise = collectPdf(document, options.signal);
  // Rendering is cooperative and may yield before the caller awaits stream
  // completion. Attach a handler immediately so cancellation/page-limit errors
  // cannot be reported as transient unhandled rejections during that yield.
  void outputPromise.catch(() => undefined);
  document.on('pageAdded', () => {
    pageCount += 1;
    if (pageCount > MAX_PAGES) {
      document.destroy(new ArtifactPdfError('ARTIFACT_PDF_PAGE_LIMIT', 'Generated PDF exceeds the page limit.'));
    }
  });

  try {
    const structure = document.struct('Document');
    document.addStructure(structure);
    await renderBlocks(document, tokens, { indent: 0, structure }, 0, options.signal);
    checkCancelled(options.signal);
    document.end();
  } catch (error) {
    document.destroy(error instanceof Error ? error : new Error('PDF rendering failed.'));
    await outputPromise.catch(() => undefined);
    if (error instanceof ArtifactPdfError) throw error;
    if (options.signal?.aborted) throw cancelled();
    throw new ArtifactPdfError('ARTIFACT_PDF_MARKDOWN_INVALID', 'Markdown could not be rendered as a PDF.');
  }

  try {
    return await outputPromise;
  } catch (error) {
    if (error instanceof ArtifactPdfError) throw error;
    if (options.signal?.aborted) throw cancelled();
    throw new ArtifactPdfError('ARTIFACT_PDF_MARKDOWN_INVALID', 'Markdown could not be rendered as a PDF.');
  }
}
