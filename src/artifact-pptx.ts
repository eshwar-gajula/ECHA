import { Worker } from 'node:worker_threads';
import { marked, type Token, type Tokens } from 'marked';

export type ArtifactPptxErrorCode =
  | 'ARTIFACT_PPTX_SOURCE_TOO_LARGE'
  | 'ARTIFACT_PPTX_OUTPUT_TOO_LARGE'
  | 'ARTIFACT_PPTX_TOO_COMPLEX'
  | 'ARTIFACT_PPTX_CANCELLED'
  | 'ARTIFACT_PPTX_RENDER_FAILED';

export class ArtifactPptxError extends Error {
  constructor(readonly code: ArtifactPptxErrorCode, message: string) {
    super(message);
    this.name = 'ArtifactPptxError';
  }
}

export type RenderMarkdownPptxOptions = {
  signal?: AbortSignal;
  revision?: number;
  onProgress?: (phase: 'writing') => void;
};

type WorkerResult =
  | { ok: true; bytes: Uint8Array }
  | { ok: false; error: { code: ArtifactPptxErrorCode; message: string } };
type WorkerMessage = { type: 'progress'; phase: 'writing' } | { type: 'result'; result: WorkerResult };

const MAX_SOURCE_BYTES = 256_000;
const MAX_OUTPUT_BYTES = 12 * 1024 * 1024;
const MAX_TOKENS = 8_000;
const MAX_NESTING = 24;
const MAX_SLIDES = 400;
const MAX_BLOCKS_PER_SLIDE = 14;
const MAX_TEXT_PER_SLIDE = 1_700;
const MAX_BLOCK_CHARACTERS = 800;

type SlidePlan = { title: string; blocks: string[]; textLength: number };
type PptxSlide = {
  background: { color: string };
  addShape(type: 'rect' | 'line', options: Record<string, unknown>): void;
  addText(text: string, options: Record<string, unknown>): void;
};
type PptxDocument = {
  layout: string;
  author: string;
  subject: string;
  title: string;
  company: string;
  lang: string;
  addSlide(): PptxSlide;
  write(options: { outputType: 'nodebuffer'; compression: boolean }): Promise<Buffer | Uint8Array>;
};
type PptxConstructor = new () => PptxDocument;

function cancelled(): ArtifactPptxError {
  return new ArtifactPptxError('ARTIFACT_PPTX_CANCELLED', 'PowerPoint export was cancelled.');
}

function checkCancelled(signal?: AbortSignal): void {
  if (signal?.aborted) throw cancelled();
}

function safeText(value: string): string {
  let output = '';
  for (const character of value.replace(/\r\n?/gu, '\n').replace(/\t/gu, '    ')) {
    const codePoint = character.codePointAt(0)!;
    const valid = codePoint === 0x9 || codePoint === 0xa || codePoint === 0xd ||
      (codePoint >= 0x20 && codePoint <= 0xd7ff) || (codePoint >= 0xe000 && codePoint <= 0xfffd) ||
      (codePoint >= 0x10000 && codePoint <= 0x10ffff);
    output += valid ? character : '\uFFFD';
  }
  return output;
}

function isList(token: Token): token is Tokens.List {
  return token.type === 'list' && 'items' in token && Array.isArray(token.items);
}

function isTable(token: Token): token is Tokens.Table {
  return token.type === 'table' && 'header' in token && Array.isArray(token.header) && 'rows' in token && Array.isArray(token.rows);
}

function tokenChildren(token: Token): Token[] {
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
      throw new ArtifactPptxError('ARTIFACT_PPTX_TOO_COMPLEX', 'Markdown exceeds the PowerPoint export complexity limit.');
    }
    for (const child of tokenChildren(current.token)) pending.push({ token: child, depth: current.depth + 1 });
  }
}

function inlineText(tokens: Token[], depth = 0): string {
  if (depth > MAX_NESTING) return '';
  let output = '';
  for (const token of tokens) {
    switch (token.type) {
      case 'text':
        output += 'tokens' in token && Array.isArray(token.tokens) ? inlineText(token.tokens, depth + 1) : token.text;
        break;
      case 'escape':
      case 'codespan':
        output += token.text;
        break;
      case 'strong':
      case 'em':
      case 'del':
      case 'link':
        output += inlineText(token.tokens ?? [], depth + 1);
        break;
      case 'image':
        output += token.text;
        break;
      case 'br':
        output += '\n';
        break;
      case 'html':
      case 'def':
        // Never emit raw HTML, link destinations or other active markup.
        break;
      default:
        break;
    }
  }
  return safeText(output);
}

function listLines(list: Tokens.List, depth = 0): string[] {
  if (depth > MAX_NESTING) return [];
  const lines: string[] = [];
  for (let index = 0; index < list.items.length; index += 1) {
    const item = list.items[index]!;
    const parts: string[] = [];
    const nestedLines: string[] = [];
    for (const token of item.tokens) {
      if (token.type === 'list' && isList(token)) {
        nestedLines.push(...listLines(token, depth + 1));
      } else if (token.type === 'paragraph' && 'tokens' in token && Array.isArray(token.tokens)) {
        const text = inlineText(token.tokens);
        if (text) parts.push(text);
      } else if (token.type === 'text') {
        const text = 'tokens' in token && Array.isArray(token.tokens) ? inlineText(token.tokens) : token.text;
        if (text) parts.push(text);
      } else if (token.type === 'code') {
        if (token.text) parts.push(token.text);
      }
    }
    const prefix = list.ordered ? `${index + 1}.` : '•';
    if (item.task) parts.unshift(item.checked ? '[x]' : '[ ]');
    lines.push(`${'  '.repeat(depth)}${prefix} ${parts.join(' ')}`.trimEnd());
    lines.push(...nestedLines);
  }
  return lines;
}

function blockTexts(token: Token): string[] {
  switch (token.type) {
    case 'paragraph':
      return [inlineText((token as Tokens.Paragraph).tokens)];
    case 'text':
      return [inlineText(token.tokens ?? [])];
    case 'code':
      return [safeText((token as Tokens.Code).text)];
    case 'blockquote':
      return (token as Tokens.Blockquote).tokens.flatMap(blockTexts).filter(Boolean).map(value => `› ${value}`);
    case 'list':
      return isList(token) ? listLines(token) : [];
    case 'table': {
      if (!isTable(token)) return [];
      return [token.header.map(cell => inlineText(cell.tokens)).join('  |  '), ...token.rows.map(row => row.map(cell => inlineText(cell.tokens)).join('  |  '))];
    }
    case 'hr':
      return ['────────────────────────────────────────'];
    default:
      // HTML and unsupported tokens intentionally fail closed.
      return [];
  }
}

function splitText(value: string): string[] {
  const text = safeText(value).trim();
  if (!text) return [];
  const output: string[] = [];
  let remaining = text;
  while (remaining.length > MAX_BLOCK_CHARACTERS) {
    let splitAt = remaining.lastIndexOf(' ', MAX_BLOCK_CHARACTERS);
    if (splitAt < Math.floor(MAX_BLOCK_CHARACTERS / 2)) splitAt = MAX_BLOCK_CHARACTERS;
    output.push(remaining.slice(0, splitAt).trimEnd());
    remaining = remaining.slice(splitAt).trimStart();
  }
  if (remaining) output.push(remaining);
  return output;
}

function addBlock(slides: SlidePlan[], value: string): void {
  for (const block of splitText(value)) {
    let current = slides.at(-1)!;
    if (current.blocks.length >= MAX_BLOCKS_PER_SLIDE || current.textLength + block.length > MAX_TEXT_PER_SLIDE) {
      if (slides.length >= MAX_SLIDES) throw new ArtifactPptxError('ARTIFACT_PPTX_TOO_COMPLEX', 'Markdown creates too many PowerPoint slides.');
      current = { title: `${current.title} (continued)`, blocks: [], textLength: 0 };
      slides.push(current);
    }
    current.blocks.push(block);
    current.textLength += block.length;
  }
}

function planSlides(tokens: Token[], revision?: number): SlidePlan[] {
  const slides: SlidePlan[] = [{ title: `ECHA artifact${revision ? ` · revision ${revision}` : ''}`, blocks: [], textLength: 0 }];
  let hasSeenHeading = false;
  for (const token of tokens) {
    if (token.type === 'heading') {
      const title = inlineText((token as Tokens.Heading).tokens).trim();
      if (title) {
        if (!hasSeenHeading && slides.length === 1 && slides[0]!.blocks.length === 0) slides[0]!.title = title.slice(0, 160);
        else {
          if (slides.length >= MAX_SLIDES) throw new ArtifactPptxError('ARTIFACT_PPTX_TOO_COMPLEX', 'Markdown creates too many PowerPoint slides.');
          slides.push({ title: title.slice(0, 160), blocks: [], textLength: 0 });
        }
        hasSeenHeading = true;
      }
      continue;
    }
    for (const block of blockTexts(token)) addBlock(slides, block);
  }
  return slides;
}

function addSlide(pptx: PptxDocument, plan: SlidePlan, page: number, total: number, revision?: number): void {
  const slide = pptx.addSlide();
  slide.background = { color: 'F7F9F5' };
  slide.addShape('rect', { x: 0, y: 0, w: 13.333, h: 0.12, line: { color: '174B34', transparency: 100 }, fill: { color: '174B34' } });
  slide.addText(plan.title, { x: 0.68, y: 0.48, w: 11.95, h: 0.7, fontFace: 'Aptos Display', fontSize: 28,
    bold: true, color: '17452F', margin: 0, breakLine: false, fit: 'shrink', valign: 'mid' });
  const content = plan.blocks.join('\n\n');
  if (content) slide.addText(content, { x: 0.74, y: 1.42, w: 11.85, h: 5.45, fontFace: 'Aptos', fontSize: 17,
    color: '27382D', margin: 0.06, breakLine: false, fit: 'shrink', valign: 'top', paraSpaceAfterPt: 9, lineSpacingMultiple: 1.08 });
  slide.addShape('line', { x: 0.72, y: 7.12, w: 11.9, h: 0, line: { color: 'DCE5D9', width: 1 } });
  slide.addText(`ECHA${revision ? ` · Revision ${revision}` : ''}`, { x: 0.74, y: 7.2, w: 5, h: 0.16, fontFace: 'Aptos', fontSize: 8,
    color: '728174', margin: 0, breakLine: false, fit: 'shrink' });
  slide.addText(`${page} / ${total}`, { x: 11.4, y: 7.2, w: 1.2, h: 0.16, fontFace: 'Aptos', fontSize: 8,
    color: '728174', align: 'right', margin: 0, breakLine: false, fit: 'shrink' });
}

/** Render a bounded Markdown presentation inside an interruptible worker thread. */
export async function renderMarkdownPptx(markdown: string, options: RenderMarkdownPptxOptions = {}): Promise<Buffer> {
  checkCancelled(options.signal);
  if (Buffer.byteLength(markdown, 'utf8') > MAX_SOURCE_BYTES) {
    throw new ArtifactPptxError('ARTIFACT_PPTX_SOURCE_TOO_LARGE', 'Markdown source exceeds the PowerPoint export size limit.');
  }

  const sourceModule = import.meta.url;
  const isTypeScript = sourceModule.endsWith('.ts');
  const workerUrl = new URL(isTypeScript ? './artifact-pptx-worker.ts' : './artifact-pptx-worker.js', sourceModule);
  const worker = new Worker(workerUrl, {
    workerData: { markdown, revision: options.revision },
    ...(isTypeScript ? { execArgv: ['--import', 'tsx'] } : {})
  });
  let abortHandler: (() => void) | undefined;
  const result = new Promise<WorkerResult>((resolve, reject) => {
    let received = false;
    worker.on('message', (message: WorkerMessage) => {
      if (message.type === 'progress') {
        try { options.onProgress?.(message.phase); }
        catch (error) {
          received = true;
          reject(error);
          void worker.terminate();
        }
        return;
      }
      received = true;
      resolve(message.result);
    });
    worker.once('error', reject);
    worker.once('exit', code => {
      if (!received) reject(new Error(`PowerPoint renderer worker exited with code ${code}.`));
    });
  });
  let abortPromise: Promise<never> | undefined;
  if (options.signal) {
    abortPromise = new Promise<never>((_resolve, reject) => {
      abortHandler = () => {
        void worker.terminate().then(() => reject(cancelled()), () => reject(cancelled()));
      };
      options.signal!.addEventListener('abort', abortHandler, { once: true });
    });
  }

  try {
    checkCancelled(options.signal);
    const workerResult = await (abortPromise ? Promise.race([result, abortPromise]) : result);
    checkCancelled(options.signal);
    if (!workerResult.ok) {
      if (workerResult.error.code === 'ARTIFACT_PPTX_CANCELLED') throw cancelled();
      if (workerResult.error.code === 'ARTIFACT_PPTX_SOURCE_TOO_LARGE' ||
          workerResult.error.code === 'ARTIFACT_PPTX_OUTPUT_TOO_LARGE' ||
          workerResult.error.code === 'ARTIFACT_PPTX_TOO_COMPLEX') {
        throw new ArtifactPptxError(workerResult.error.code, workerResult.error.message);
      }
      throw new ArtifactPptxError('ARTIFACT_PPTX_RENDER_FAILED', 'PowerPoint rendering failed.');
    }
    const output = Buffer.from(workerResult.bytes);
    if (output.byteLength < 4 || output.byteLength > MAX_OUTPUT_BYTES) {
      throw new ArtifactPptxError('ARTIFACT_PPTX_OUTPUT_TOO_LARGE', 'Generated PowerPoint file exceeds the export size limit.');
    }
    return output;
  } catch (error) {
    if (error instanceof ArtifactPptxError) throw error;
    if (options.signal?.aborted) throw cancelled();
    throw new ArtifactPptxError('ARTIFACT_PPTX_RENDER_FAILED', 'PowerPoint rendering failed.');
  } finally {
    if (abortHandler && options.signal) options.signal.removeEventListener('abort', abortHandler);
    await worker.terminate().catch(() => undefined);
  }
}

/** Worker-only implementation; the public entry point above owns cancellation. */
export async function renderMarkdownPptxCore(markdown: string, revision?: number, onWritingStart?: () => void): Promise<Buffer> {
  if (Buffer.byteLength(markdown, 'utf8') > MAX_SOURCE_BYTES) {
    throw new ArtifactPptxError('ARTIFACT_PPTX_SOURCE_TOO_LARGE', 'Markdown source exceeds the PowerPoint export size limit.');
  }

  let tokens: Token[];
  try { tokens = marked.lexer(markdown) as Token[]; }
  catch { throw new ArtifactPptxError('ARTIFACT_PPTX_TOO_COMPLEX', 'Markdown could not be parsed for PowerPoint export.'); }
  enforceTokenBounds(tokens);
  const plans = planSlides(tokens, revision);
  if (plans.length > MAX_SLIDES) throw new ArtifactPptxError('ARTIFACT_PPTX_TOO_COMPLEX', 'Markdown creates too many PowerPoint slides.');

  const pptxgen = (await import('pptxgenjs')).default;
  const Pptx = pptxgen as unknown as PptxConstructor;
  const pptx = new Pptx();
  pptx.layout = 'LAYOUT_WIDE';
  pptx.author = 'ECHA';
  pptx.subject = 'Immutable project artifact revision';
  pptx.title = `ECHA artifact${revision ? ` revision ${revision}` : ''}`;
  pptx.company = 'ECHA';
  pptx.lang = 'en-US';
  plans.forEach((plan, index) => addSlide(pptx, plan, index + 1, plans.length, revision));

  try {
    onWritingStart?.();
    const bytes = await pptx.write({ outputType: 'nodebuffer', compression: false });
    const output = Buffer.from(bytes);
    if (output.byteLength < 4 || output.byteLength > MAX_OUTPUT_BYTES) {
      throw new ArtifactPptxError('ARTIFACT_PPTX_OUTPUT_TOO_LARGE', 'Generated PowerPoint file exceeds the export size limit.');
    }
    return output;
  } catch (error) {
    if (error instanceof ArtifactPptxError) throw error;
    throw new ArtifactPptxError('ARTIFACT_PPTX_RENDER_FAILED', 'PowerPoint rendering failed.');
  }
}
