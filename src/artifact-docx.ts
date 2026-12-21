import { AlignmentType, Document, HeadingLevel, LevelFormat, Packer, Paragraph, Table, TableCell, TableRow, TextRun, WidthType,
  type ILevelsOptions, type IParagraphOptions } from 'docx';
import { marked, type Token, type Tokens } from 'marked';

export type ArtifactDocxErrorCode =
  | 'ARTIFACT_DOCX_SOURCE_TOO_LARGE'
  | 'ARTIFACT_DOCX_OUTPUT_TOO_LARGE'
  | 'ARTIFACT_DOCX_TOO_COMPLEX'
  | 'ARTIFACT_DOCX_TABLE_LIMIT_EXCEEDED'
  | 'ARTIFACT_DOCX_MARKDOWN_INVALID'
  | 'ARTIFACT_DOCX_CANCELLED';

export class ArtifactDocxError extends Error {
  constructor(readonly code: ArtifactDocxErrorCode, message: string) {
    super(message);
    this.name = 'ArtifactDocxError';
  }
}

export type RenderMarkdownDocxOptions = { signal?: AbortSignal };

const MAX_SOURCE_BYTES = 256_000;
const MAX_OUTPUT_BYTES = 8 * 1024 * 1024;
const MAX_TOKENS = 8_000;
const MAX_NESTING = 24;
const MAX_LIST_LEVEL = 8;
const MAX_TABLE_ROWS = 500;
const MAX_TABLE_COLUMNS = 20;
const YIELD_EVERY = 64;
const NUMBERING_REF = 'echa-artifact-numbered-list';

type InlineStyle = { bold?: boolean; italics?: boolean; strike?: boolean; font?: string };
type DocxBlock = Paragraph | Table;
type RenderContext = { indent: number };

function cancelled(): ArtifactDocxError {
  return new ArtifactDocxError('ARTIFACT_DOCX_CANCELLED', 'DOCX export was cancelled.');
}

function checkCancelled(signal?: AbortSignal): void {
  if (signal?.aborted) throw cancelled();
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

function listToken(token: Token): token is Tokens.List {
  return token.type === 'list' && 'items' in token && Array.isArray(token.items);
}

function tableToken(token: Token): token is Tokens.Table {
  return token.type === 'table' && 'header' in token && Array.isArray(token.header) && 'rows' in token && Array.isArray(token.rows);
}

function tokenChildren(token: Token): Token[] {
  const children: Token[] = [];
  if ('tokens' in token && Array.isArray(token.tokens)) children.push(...token.tokens);
  if (listToken(token)) for (const item of token.items) children.push(...item.tokens);
  else if (tableToken(token)) {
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
      throw new ArtifactDocxError('ARTIFACT_DOCX_TOO_COMPLEX', 'Markdown exceeds the DOCX export complexity limit.');
    }
    for (const child of tokenChildren(current.token)) pending.push({ token: child, depth: current.depth + 1 });
  }
}

function appendText(output: TextRun[], value: string, style: InlineStyle): void {
  const text = safeText(value);
  if (!text) return;
  output.push(new TextRun({ text, ...style }));
}

function inlineRuns(tokens: Token[], output: TextRun[] = [], style: InlineStyle = {}, depth = 0): TextRun[] {
  if (depth > MAX_NESTING) return output;
  for (const token of tokens) {
    switch (token.type) {
      case 'text':
        if (token.tokens) inlineRuns(token.tokens, output, style, depth + 1);
        else appendText(output, token.text, style);
        break;
      case 'escape':
        appendText(output, token.text, style);
        break;
      case 'codespan':
        appendText(output, token.text, { ...style, font: 'Consolas' });
        break;
      case 'strong':
        inlineRuns(token.tokens ?? [], output, { ...style, bold: true }, depth + 1);
        break;
      case 'em':
        inlineRuns(token.tokens ?? [], output, { ...style, italics: true }, depth + 1);
        break;
      case 'del':
        inlineRuns(token.tokens ?? [], output, { ...style, strike: true }, depth + 1);
        break;
      case 'link':
        // Keep only the visible label. Never create a relationship or click action.
        inlineRuns(token.tokens ?? [], output, style, depth + 1);
        break;
      case 'image':
        // Keep only accessible alt text. Never fetch or embed remote images.
        appendText(output, token.text, style);
        break;
      case 'br':
        output.push(new TextRun({ break: 1 }));
        break;
      case 'html':
      case 'def':
        // Raw HTML and reference definitions are untrusted and omitted.
        break;
      default:
        // Unsupported inline token types fail closed.
        break;
    }
  }
  return output;
}

function paragraph(tokens: Token[], context: RenderContext, extra: Partial<IParagraphOptions> = {}): Paragraph {
  const children = inlineRuns(tokens);
  return new Paragraph({
    children: children.length ? children : [new TextRun(' ')],
    ...(context.indent > 0 ? { indent: { left: context.indent } } : {}),
    ...extra
  });
}

function listItemRuns(item: Tokens.ListItem): TextRun[] {
  const output: TextRun[] = [];
  let first = true;
  for (const token of item.tokens) {
    if (token.type === 'list' || token.type === 'space' || token.type === 'checkbox' || token.type === 'html') continue;
    if (!first) appendText(output, ' ', {});
    if (token.type === 'paragraph' && 'tokens' in token && Array.isArray(token.tokens)) inlineRuns(token.tokens, output);
    else if (token.type === 'text') {
      if (token.tokens) inlineRuns(token.tokens, output);
      else appendText(output, token.text, {});
    } else if (token.type === 'code') appendText(output, token.text, { font: 'Consolas' });
    first = false;
  }
  if (item.task) output.unshift(new TextRun(item.checked ? '[x] ' : '[ ] '));
  if (!output.length) output.push(new TextRun(' '));
  return output;
}

function orderedLevels(): ILevelsOptions[] {
  return Array.from({ length: MAX_LIST_LEVEL + 1 }, (_, level) => ({
    level,
    format: LevelFormat.DECIMAL,
    text: `${Array.from({ length: level + 1 }, (_, index) => `%${index + 1}`).join('.')}.`,
    alignment: AlignmentType.LEFT,
    start: 1,
    style: { paragraph: { indent: { left: 720 * (level + 1), hanging: 360 } } }
  }));
}

function cellText(cell: Tokens.TableCell, header: boolean): TextRun[] {
  const children = inlineRuns(cell.tokens, [], header ? { bold: true } : {});
  return children.length ? children : [new TextRun(' ')];
}

function buildTable(table: Tokens.Table): Table {
  const width = Math.max(table.header.length, ...table.rows.map(row => row.length));
  if (width < 1 || width > MAX_TABLE_COLUMNS || table.rows.length > MAX_TABLE_ROWS) {
    throw new ArtifactDocxError('ARTIFACT_DOCX_TABLE_LIMIT_EXCEEDED', 'A Markdown table exceeds the DOCX row or column limit.');
  }
  const cellWidth = Math.max(1, Math.floor(9360 / width));
  const makeRow = (cells: Tokens.TableCell[], header: boolean) => new TableRow({
    tableHeader: header,
    cantSplit: true,
    children: Array.from({ length: width }, (_, index) => {
      const cell = cells[index];
      const runs = cell ? cellText(cell, header) : [new TextRun(' ')];
      return new TableCell({
        width: { size: cellWidth, type: WidthType.DXA },
        margins: { top: 80, bottom: 80, left: 100, right: 100 },
        children: [new Paragraph({ children: runs })]
      });
    })
  });
  const rows = [makeRow(table.header, true), ...table.rows.map(row => makeRow(row, false))];
  return new Table({ rows, width: { size: 100, type: WidthType.PERCENTAGE }, columnWidths: Array.from({ length: width }, () => cellWidth) });
}

async function renderList(list: Tokens.List, context: RenderContext, depth: number, signal?: AbortSignal, output: DocxBlock[] = []): Promise<DocxBlock[]> {
  if (depth > MAX_LIST_LEVEL) throw new ArtifactDocxError('ARTIFACT_DOCX_TOO_COMPLEX', 'Markdown list nesting exceeds the DOCX export limit.');
  const reference = `${NUMBERING_REF}-${++listReferenceCounter.value}`;
  const levels = orderedLevels();
  for (let index = 0; index < list.items.length; index += 1) {
    checkCancelled(signal);
    const item = list.items[index]!;
    output.push(new Paragraph({
      children: listItemRuns(item),
      ...(context.indent > 0 ? { indent: { left: context.indent } } : {}),
      ...(item.task ? {} : list.ordered
        ? { numbering: { reference: { reference, levels: levels.map(level => ({ ...level })) }, level: depth, ...(index === 0 ? { restart: true } : {}) } }
        : { bullet: { level: depth } })
    }));
    for (const nested of item.tokens) if (listToken(nested)) await renderList(nested, context, depth + 1, signal, output);
    if ((index + 1) % YIELD_EVERY === 0) {
      await new Promise<void>(resolve => setImmediate(resolve));
      checkCancelled(signal);
    }
  }
  return output;
}

const listReferenceCounter = { value: 0 };

async function renderBlocks(tokens: Token[], context: RenderContext, depth: number, signal?: AbortSignal): Promise<DocxBlock[]> {
  if (depth > MAX_NESTING) throw new ArtifactDocxError('ARTIFACT_DOCX_TOO_COMPLEX', 'Markdown block nesting exceeds the DOCX export limit.');
  const output: DocxBlock[] = [];
  for (let index = 0; index < tokens.length; index += 1) {
    checkCancelled(signal);
    const token = tokens[index]!;
    switch (token.type) {
      case 'heading': {
        const heading = token as Tokens.Heading;
        const levels = [HeadingLevel.TITLE, HeadingLevel.HEADING_1, HeadingLevel.HEADING_2,
          HeadingLevel.HEADING_3, HeadingLevel.HEADING_4, HeadingLevel.HEADING_5, HeadingLevel.HEADING_6];
        output.push(paragraph(heading.tokens, context, { heading: levels[heading.depth] ?? HeadingLevel.HEADING_6,
          keepNext: true }));
        break;
      }
      case 'paragraph':
        output.push(paragraph((token as Tokens.Paragraph).tokens, context, { spacing: { after: 160 } }));
        break;
      case 'text':
        output.push(paragraph(token.tokens ?? [], context, { spacing: { after: 120 } }));
        break;
      case 'code': {
        const code = token as Tokens.Code;
        output.push(new Paragraph({
          children: [new TextRun({ text: safeText(code.text), font: 'Consolas', size: 18 })],
          ...(context.indent > 0 ? { indent: { left: context.indent } } : {}),
          spacing: { after: 160 }
        }));
        break;
      }
      case 'blockquote': {
        const nested = await renderBlocks((token as Tokens.Blockquote).tokens, { indent: context.indent + 360 }, depth + 1, signal);
        output.push(...nested);
        break;
      }
      case 'list':
        if (listToken(token)) await renderList(token, context, 0, signal, output);
        break;
      case 'table':
        if (tableToken(token)) output.push(buildTable(token));
        break;
      case 'hr':
        output.push(new Paragraph({ text: '────────────────────────────────────────', spacing: { before: 80, after: 160 } }));
        break;
      case 'space':
      case 'def':
      case 'html':
        // Layout whitespace is represented by paragraph spacing; raw HTML is omitted.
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
  return output;
}

/** Render a bounded, self-contained Word document from one immutable Markdown revision. */
export async function renderMarkdownDocx(markdown: string, options: RenderMarkdownDocxOptions = {}): Promise<Buffer> {
  checkCancelled(options.signal);
  listReferenceCounter.value = 0;
  if (Buffer.byteLength(markdown, 'utf8') > MAX_SOURCE_BYTES) {
    throw new ArtifactDocxError('ARTIFACT_DOCX_SOURCE_TOO_LARGE', 'Markdown source exceeds the DOCX export size limit.');
  }

  let tokens: Token[];
  try { tokens = marked.lexer(markdown) as Token[]; }
  catch { throw new ArtifactDocxError('ARTIFACT_DOCX_MARKDOWN_INVALID', 'Markdown could not be parsed for DOCX export.'); }
  enforceTokenBounds(tokens);
  checkCancelled(options.signal);

  const children = await renderBlocks(tokens, { indent: 0 }, 0, options.signal);
  if (!children.some(child => child instanceof Paragraph || child instanceof Table)) children.push(new Paragraph(' '));
  checkCancelled(options.signal);

  const document = new Document({
    title: 'ECHA artifact export',
    subject: 'Immutable project artifact revision',
    creator: 'ECHA',
    description: 'Generated from a bounded Markdown project artifact revision.',
    numbering: { config: [] },
    sections: [{
      properties: { page: { margin: { top: 1080, right: 1080, bottom: 1080, left: 1080 } } },
      children
    }]
  });

  let abortHandler: (() => void) | undefined;
  let abortPromise: Promise<never> | undefined;
  if (options.signal) {
    abortPromise = new Promise<never>((_resolve, reject) => {
      abortHandler = () => reject(cancelled());
      options.signal!.addEventListener('abort', abortHandler, { once: true });
    });
  }
  try {
    checkCancelled(options.signal);
    const packed = Packer.toBuffer(document);
    void packed.catch(() => undefined);
    const bytes = await (abortPromise ? Promise.race([packed, abortPromise]) : packed);
    checkCancelled(options.signal);
    if (bytes.byteLength < 4 || bytes.byteLength > MAX_OUTPUT_BYTES) {
      throw new ArtifactDocxError('ARTIFACT_DOCX_OUTPUT_TOO_LARGE', 'Generated DOCX exceeds the output size limit.');
    }
    return bytes;
  } catch (error) {
    if (error instanceof ArtifactDocxError) throw error;
    if (options.signal?.aborted) throw cancelled();
    throw new ArtifactDocxError('ARTIFACT_DOCX_MARKDOWN_INVALID', 'Markdown could not be rendered as a DOCX document.');
  } finally {
    if (abortHandler) options.signal?.removeEventListener('abort', abortHandler);
  }
}
