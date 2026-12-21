import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DocumentIntelligenceError, parseDocument } from '../src/documents.js';

async function parse(name: string, text: string, limits: Parameters<typeof parseDocument>[1] = {}) {
  return parseDocument({ name, bytes: new TextEncoder().encode(text) }, limits);
}

async function expectCode(action: () => unknown, code: string) {
  await assert.rejects(Promise.resolve().then(action), error => error instanceof DocumentIntelligenceError && error.code === code);
}

test('Markdown and code extraction preserve section and source line references in bounded overlapping chunks', async () => {
  const markdown = await parse('guide.md', '# Setup\nInstall the package.\n\n## Validation\nRun the checks.', { chunkCharacters: 64, overlapCharacters: 8 });
  assert.equal(markdown.format, 'markdown');
  assert.ok(markdown.chunks.length >= 1);
  assert.ok(markdown.chunks.some(chunk => chunk.references.some(reference => reference.kind === 'section' && reference.title === 'Validation' && reference.line === 5)));
  const code = await parse('main.ts', 'const first = 1;\nconst second = first + 1;');
  assert.equal(code.format, 'code');
  assert.ok(code.chunks[0]!.references.some(reference => reference.kind === 'line' && reference.line === 2));
  assert.equal((await parse('Makefile', 'build:\n\tcompile')).format, 'code');
});

test('JSON leaves retain escaped JSON Pointer references and reject malformed or deeply nested input', async () => {
  const document = await parse('settings.json', '{"server/config":{"enabled":true,"items":["one","two"]}}');
  assert.equal(document.format, 'json');
  assert.ok(document.chunks.some(chunk => chunk.references.some(reference => reference.kind === 'json-pointer' && reference.pointer === '/server~1config/enabled')));
  assert.ok(document.chunks.some(chunk => chunk.text.includes('/server~1config/items/1: two')));
  await expectCode(() => parse('broken.json', '{"x":'), 'DOCUMENT_MALFORMED');
  await expectCode(() => parse('deep.json', `${'['.repeat(5)}0${']'.repeat(5)}`, { maxDepth: 4 }), 'DOCUMENT_LIMIT_EXCEEDED');
});

test('CSV handles quoted delimiters and multiline fields while retaining one-based cell addresses', async () => {
  const document = await parse('table.csv', 'Name,Description\r\n"Ada Lovelace","First,\nprogrammer"\r\nAlan,"Analytical engine"');
  assert.equal(document.format, 'csv');
  assert.ok(document.chunks.some(chunk => chunk.references.some(reference => reference.kind === 'cell' && reference.address === 'B2' && reference.header === 'Description')));
  assert.ok(document.chunks.some(chunk => chunk.text.includes('First,\nprogrammer')));
  const wide = await parse('wide.csv', `${Array.from({ length: 27 }, (_, i) => String(i)).join(',')}`);
  assert.ok(wide.chunks.some(chunk => chunk.references.some(reference => reference.kind === 'cell' && reference.address === 'AA1')));
  await expectCode(() => parse('broken.csv', '"unterminated'), 'DOCUMENT_MALFORMED');
});

test('XML extracts text with indexed element paths and rejects DTDs, entities, and malformed nesting', async () => {
  const document = await parse('feed.xml', '<?xml version="1.0"?><root><item>A &amp; B</item><item><![CDATA[second]]></item></root>');
  assert.equal(document.format, 'xml');
  assert.ok(document.chunks.some(chunk => chunk.references.some(reference => reference.kind === 'xml-path' && reference.path === '/root[1]/item[2]')));
  await expectCode(() => parse('unsafe.xml', '<!DOCTYPE root [<!ENTITY x SYSTEM "file:///secret">]><root>&x;</root>'), 'DOCUMENT_MALFORMED');
  await expectCode(() => parse('bad.xml', '<root><item></root>'), 'DOCUMENT_MALFORMED');
  await expectCode(() => parse('bad-attribute.xml', '<root path=unquoted>text</root>'), 'DOCUMENT_MALFORMED');
  await expectCode(() => parse('bad-entity.xml', '<root>&unknown;</root>'), 'DOCUMENT_MALFORMED');
  await expectCode(() => parse('bad-cdata-close.xml', '<root>invalid]]>text</root>'), 'DOCUMENT_MALFORMED');
  await expectCode(() => parse('duplicate-attribute.xml', '<root name="one" name="two"/>'), 'DOCUMENT_MALFORMED');
});

test('HTML extraction excludes executable and style blocks and keeps heading context', async () => {
  const document = await parse('page.html', '<h1>Overview</h1><p>Useful &amp; safe text.</p><script>API_KEY="secret"</script><style>hidden</style>');
  const content = document.chunks.map(chunk => chunk.text).join('\n');
  assert.match(content, /Useful & safe text/);
  assert.doesNotMatch(content, /secret|hidden/);
  assert.ok(document.chunks.some(chunk => chunk.references.some(reference => reference.kind === 'section' && reference.title === 'Overview')));
  const unclosedScript = await parse('broken.html', '<p>Visible</p><script>password="private"');
  assert.doesNotMatch(unclosedScript.chunks.map(chunk => chunk.text).join('\n'), /private/);
  await expectCode(() => parse('incomplete.html', '<script password="short-secret"'), 'DOCUMENT_MALFORMED');
});

test('document parsing enforces byte, chunk, block, UTF-8, name, and format limits', async () => {
  await expectCode(() => parse('large.txt', '12345', { maxBytes: 4 }), 'DOCUMENT_LIMIT_EXCEEDED');
  await expectCode(() => parse('large.txt', 'word '.repeat(400), { chunkCharacters: 64, overlapCharacters: 8, maxChunks: 1 }), 'DOCUMENT_LIMIT_EXCEEDED');
  await expectCode(() => parse('many.txt', 'a\nb\nc', { maxStructuredNodes: 2 }), 'DOCUMENT_LIMIT_EXCEEDED');
  await expectCode(() => parseDocument({ name: 'bad.txt', bytes: new Uint8Array([0xff, 0xfe]) }), 'DOCUMENT_MALFORMED');
  await expectCode(() => parseDocument({ name: '../outside.pdf', bytes: new Uint8Array([0x25, 0x50]) }), 'DOCUMENT_MALFORMED');
  await expectCode(() => parseDocument({ name: '../bad:name.txt', bytes: new TextEncoder().encode('ok') }), 'DOCUMENT_NAME_INVALID');
  await expectCode(() => parse('scanned.pdf', 'not parsed'), 'DOCUMENT_MALFORMED');
  await expectCode(() => parse('image.png', 'not parsed'), 'DOCUMENT_MALFORMED');
});

test('document parsing stops immediately when its request is already cancelled', async () => {
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(
    parseDocument({ name: 'safe.txt', bytes: new TextEncoder().encode('must not be parsed') }, {}, controller.signal),
    error => error instanceof DOMException && error.name === 'AbortError'
  );
});

test('image OCR requires an explicitly available local engine and enforces dimensions before starting it', async () => {
  const previousEnginePath = process.env.ECHA_TESSERACT_PATH;
  process.env.ECHA_TESSERACT_PATH = 'C:\\missing-local-tesseract\\tesseract.exe';
  try {
    const validPng = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9WlXs2sAAAAASUVORK5CYII=', 'base64');
    await expectCode(() => parseDocument({ name: 'image.png', bytes: validPng }), 'DOCUMENT_OCR_UNAVAILABLE');

    const oversizedPng = new Uint8Array(24);
    oversizedPng.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
    oversizedPng.set([0x49, 0x48, 0x44, 0x52], 12);
    const view = new DataView(oversizedPng.buffer);
    view.setUint32(16, 10_000);
    view.setUint32(20, 10_000);
    await expectCode(() => parseDocument({ name: 'large-image.png', bytes: oversizedPng }), 'DOCUMENT_LIMIT_EXCEEDED');
  } finally {
    if (previousEnginePath === undefined) delete process.env.ECHA_TESSERACT_PATH;
    else process.env.ECHA_TESSERACT_PATH = previousEnginePath;
  }
});
