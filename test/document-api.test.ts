import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Value } from 'typebox/value';
import { documentParseResponseSchema } from '../src/document-api-contracts.js';
import { Store } from '../src/storage.js';
import { createApi } from '../src/api.js';
import { MAX_DOCUMENT_REQUEST_BYTES } from '../src/document-api.js';
import { createCanvas } from '@napi-rs/canvas';
import { strToU8, zipSync, zlibSync } from 'fflate';
import { DocumentIntelligenceError, parseDocument } from '../src/documents.js';

function setup() {
  const store = new Store(':memory:');
  const project = store.createProject('Document parsing');
  const token = 'document-api-test-token-0123456789';
  const app = createApi(store, token);
  const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
  return { store, project, app, headers };
}

function zipFixture(files: Record<string, string>): Uint8Array {
  return zipSync(Object.fromEntries(Object.entries(files).map(([name, text]) => [name, strToU8(text)])));
}

function minimalPdf(text: string): Uint8Array {
  const escaped = text.replace(/[\\()]/g, character => `\\${character}`);
  const stream = text ? `BT /F1 18 Tf 72 720 Td (${escaped}) Tj ET` : '';
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    `<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}\nendstream`
  ];
  let pdf = '%PDF-1.4\n';
  const offsets = [0];
  for (const [index, object] of objects.entries()) {
    offsets.push(Buffer.byteLength(pdf));
    pdf += `${index + 1} 0 obj\n${object}\nendobj\n`;
  }
  const xrefOffset = Buffer.byteLength(pdf);
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets.slice(1)) pdf += `${String(offset).padStart(10, '0')} 00000 n \n`;
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF`;
  return Buffer.from(pdf, 'binary');
}

function scannedPdf(width: number, height: number, rgba: Uint8ClampedArray): Uint8Array {
  const rgb = Buffer.allocUnsafe(width * height * 3);
  for (let source = 0, target = 0; source < rgba.length; source += 4) {
    rgb[target++] = rgba[source]!;
    rgb[target++] = rgba[source + 1]!;
    rgb[target++] = rgba[source + 2]!;
  }
  const compressed = zlibSync(rgb);
  const content = Buffer.from('q 612 0 0 122 0 335 cm /Im0 Do Q', 'ascii');
  const imageObject = Buffer.concat([
    Buffer.from(`<< /Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /FlateDecode /Length ${compressed.length} >>\nstream\n`, 'ascii'),
    compressed,
    Buffer.from('\nendstream', 'ascii')
  ]);
  const contentObject = Buffer.concat([
    Buffer.from(`<< /Length ${content.length} >>\nstream\n`, 'ascii'),
    content,
    Buffer.from('\nendstream', 'ascii')
  ]);
  const objects = [
    Buffer.from('<< /Type /Catalog /Pages 2 0 R >>', 'ascii'),
    Buffer.from('<< /Type /Pages /Kids [3 0 R] /Count 1 >>', 'ascii'),
    Buffer.from('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /XObject << /Im0 5 0 R >> >> /Contents 4 0 R >>', 'ascii'),
    contentObject,
    imageObject
  ];
  const chunks = [Buffer.from('%PDF-1.4\n', 'ascii')];
  const offsets = [0];
  let length = chunks[0]!.length;
  for (const [index, object] of objects.entries()) {
    offsets.push(length);
    const header = Buffer.from(`${index + 1} 0 obj\n`, 'ascii');
    const trailer = Buffer.from('\nendobj\n', 'ascii');
    chunks.push(header, object, trailer);
    length += header.length + object.length + trailer.length;
  }
  const xrefOffset = length;
  let xref = `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets.slice(1)) xref += `${String(offset).padStart(10, '0')} 00000 n \n`;
  xref += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF`;
  chunks.push(Buffer.from(xref, 'ascii'));
  return Buffer.concat(chunks);
}

function ocrFixtures() {
  const canvas = createCanvas(1_500, 300);
  const context = canvas.getContext('2d');
  context.fillStyle = '#ffffff';
  context.fillRect(0, 0, 1_500, 300);
  context.fillStyle = '#000000';
  context.font = 'bold 90px Arial';
  context.fillText('ECHA LOCAL OCR 12345', 65, 190);
  const rgba = context.getImageData(0, 0, 1_500, 300).data;
  return {
    png: canvas.toBuffer('image/png'),
    pdf: scannedPdf(1_500, 300, rgba)
  };
}

test('authenticated Hono route delegates to Elysia and returns source-referenced local document chunks', async () => {
  const { store, project, app, headers } = setup();
  try {
    const content = '# Deployment guide\nUse the local adapter for safe requests.';
    const response = await app.request(`/v1/projects/${project.id}/documents/parse`, {
      method: 'POST', headers,
      body: JSON.stringify({ name: 'guide.md', contentBase64: Buffer.from(content).toString('base64') })
    });
    assert.equal(response.status, 200);
    const body = await response.json() as { document: { name: string; format: string; byteLength: number; chunks: Array<{ text: string; references: Array<{ kind: string; line?: number; title?: string }> }> } };
    assert.ok(Value.Check(documentParseResponseSchema, body));
    assert.equal(body.document.name, 'guide.md');
    assert.equal(body.document.format, 'markdown');
    assert.equal(body.document.byteLength, Buffer.byteLength(content));
    assert.match(body.document.chunks.map(chunk => chunk.text).join('\n'), /local adapter/);
    assert.ok(body.document.chunks.some(chunk => chunk.references.some(reference => reference.kind === 'section' && reference.title === 'Deployment guide')));
    assert.ok(body.document.chunks.some(chunk => chunk.references.some(reference => reference.kind === 'section' && reference.line === 1)));
  } finally { app.dispose(); store.close(); }
});

test('document route rejects unauthenticated requests before parsing and hides validation input', async () => {
  const { store, project, app, headers } = setup();
  try {
    const route = `/v1/projects/${project.id}/documents/parse`;
    const unauthorized = await app.request(route, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{' });
    assert.equal(unauthorized.status, 401);
    assert.deepEqual(await unauthorized.json(), { error: 'UNAUTHORIZED' });

    const malformedJson = await app.request(route, { method: 'POST', headers, body: '{' });
    assert.equal(malformedJson.status, 400);
    assert.deepEqual(await malformedJson.json(), { error: 'INVALID_DOCUMENT_REQUEST' });

    const invalid = await app.request(route, {
      method: 'POST', headers,
      body: JSON.stringify({ name: 'guide.txt', contentBase64: Buffer.from('private-marker').toString('base64'), unexpected: 'private-marker' })
    });
    assert.equal(invalid.status, 400);
    const responseText = await invalid.text();
    assert.match(responseText, /INVALID_DOCUMENT_REQUEST/);
    assert.doesNotMatch(responseText, /private-marker/);
  } finally { app.dispose(); store.close(); }
});

test('document route maps missing projects, unsupported files and invalid base64 to safe responses', async () => {
  const { store, project, app, headers } = setup();
  try {
    const missing = await app.request('/v1/projects/missing-project/documents/parse', {
      method: 'POST', headers, body: JSON.stringify({ name: 'guide.txt', contentBase64: 'b2s=' })
    });
    assert.equal(missing.status, 404);
    assert.deepEqual(await missing.json(), { error: 'PROJECT_NOT_FOUND' });

    const route = `/v1/projects/${project.id}/documents/parse`;
    const unsupported = await app.request(route, {
      method: 'POST', headers, body: JSON.stringify({ name: 'payload.bin', contentBase64: 'b2s=' })
    });
    assert.equal(unsupported.status, 415, await unsupported.clone().text());
    assert.deepEqual(await unsupported.json(), { error: 'DOCUMENT_FORMAT_UNSUPPORTED' });

    const malformed = await app.request(route, {
      method: 'POST', headers, body: JSON.stringify({ name: 'guide.txt', contentBase64: 'not!base64' })
    });
    assert.equal(malformed.status, 400);
    assert.deepEqual(await malformed.json(), { error: 'DOCUMENT_MALFORMED' });
  } finally { app.dispose(); store.close(); }
});

test('document route caps raw JSON and decoded document size', async () => {
  const { store, project, app, headers } = setup();
  try {
    const route = `/v1/projects/${project.id}/documents/parse`;
    const oversizedBody = JSON.stringify({ name: 'large.txt', contentBase64: 'A'.repeat(MAX_DOCUMENT_REQUEST_BYTES) });
    assert.ok(Buffer.byteLength(oversizedBody) > MAX_DOCUMENT_REQUEST_BYTES);
    const rawLimited = await app.request(route, { method: 'POST', headers, body: oversizedBody });
    assert.equal(rawLimited.status, 413);
    assert.deepEqual(await rawLimited.json(), { error: 'BODY_TOO_LARGE' });

    const decodedTooLarge = Buffer.alloc(2_000_001, 0x61).toString('base64');
    const decodedLimited = await app.request(route, {
      method: 'POST', headers, body: JSON.stringify({ name: 'large.txt', contentBase64: decodedTooLarge })
    });
    assert.equal(decodedLimited.status, 413);
    assert.deepEqual(await decodedLimited.json(), { error: 'DOCUMENT_LIMIT_EXCEEDED' });
  } finally { app.dispose(); store.close(); }
});

test('authenticated document parser extracts PDF pages and Office sections, slides, sheets and cells', async () => {
  const { store, project, app, headers } = setup();
  try {
    const route = `/v1/projects/${project.id}/documents/parse`;
    const fixtures = [
      { name: 'brief.pdf', bytes: minimalPdf('Page text from the local PDF parser.') },
      { name: 'brief.docx', bytes: zipFixture({
        'word/document.xml': '<w:document xmlns:w="urn:word"><w:body><w:p><w:r><w:t>Local document paragraph.</w:t></w:r></w:p><w:tbl><w:tr><w:tc><w:p><w:r><w:t>Ada</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>Engineer</w:t></w:r></w:p></w:tc></w:tr></w:tbl></w:body></w:document>'
      }) },
      { name: 'brief.xlsx', bytes: zipFixture({
        'xl/workbook.xml': '<workbook xmlns:r="urn:rel"><sheets><sheet name="Summary" sheetId="1" r:id="rId1"/></sheets></workbook>',
        'xl/_rels/workbook.xml.rels': '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>',
        'xl/sharedStrings.xml': '<sst><si><t>Metric</t></si><si><t>Revenue</t></si></sst>',
        'xl/worksheets/sheet1.xml': '<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c></row><row r="2"><c r="A2" t="s"><v>1</v></c><c r="B2"><v>42</v></c></row></sheetData></worksheet>'
      }) },
      { name: 'brief.pptx', bytes: zipFixture({
        'ppt/presentation.xml': '<p:presentation xmlns:p="urn:presentation" xmlns:r="urn:rel"><p:sldIdLst><p:sldId id="256" r:id="rId1"/></p:sldIdLst></p:presentation>',
        'ppt/_rels/presentation.xml.rels': '<Relationships><Relationship Id="rId1" Target="slides/slide1.xml"/></Relationships>',
        'ppt/slides/slide1.xml': '<p:sld xmlns:p="urn:presentation" xmlns:a="urn:drawing"><p:cSld><p:spTree><p:sp><p:txBody><a:p><a:r><a:t>Local slide text.</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:sld>'
      }) }
    ];

    for (const fixture of fixtures) {
      const response = await app.request(route, {
        method: 'POST', headers,
        body: JSON.stringify({ name: fixture.name, contentBase64: Buffer.from(fixture.bytes).toString('base64') })
      });
      assert.equal(response.status, 200, `${fixture.name}: ${await response.clone().text()}`);
      const result = await response.json() as { document: { format: string; chunks: Array<{ text: string; references: Array<Record<string, unknown>> }> } };
      assert.equal(result.document.format, fixture.name.split('.').at(-1));
      const text = result.document.chunks.map(chunk => chunk.text).join('\n');
      if (fixture.name.endsWith('.pdf')) {
        assert.match(text, /Page text from the local PDF parser/);
        assert.ok(result.document.chunks.some(chunk => chunk.references.some(reference => reference.kind === 'page' && reference.page === 1)));
      } else if (fixture.name.endsWith('.docx')) {
        assert.match(text, /Local document paragraph/);
        assert.match(text, /Ada/);
        assert.ok(result.document.chunks.some(chunk => chunk.references.some(reference => reference.kind === 'paragraph' && reference.paragraph === 1)));
        assert.ok(result.document.chunks.some(chunk => chunk.references.some(reference => reference.kind === 'cell' && reference.table === 1 && reference.address === 'T1R1C1')));
      } else if (fixture.name.endsWith('.xlsx')) {
        assert.match(text, /Revenue/);
        assert.match(text, /42/);
        assert.ok(result.document.chunks.some(chunk => chunk.references.some(reference => reference.kind === 'cell' && reference.sheet === 'Summary' && reference.address === 'A2' && reference.header === 'Metric')));
      } else {
        assert.match(text, /Local slide text/);
        assert.ok(result.document.chunks.some(chunk => chunk.references.some(reference => reference.kind === 'slide' && reference.slide === 1)));
      }
    }
  } finally { app.dispose(); store.close(); }
});

test('malformed and expansion-heavy office files fail with safe bounded errors', async () => {
  const { store, project, app, headers } = setup();
  try {
    const route = `/v1/projects/${project.id}/documents/parse`;
    const malformed = await app.request(route, {
      method: 'POST', headers,
      body: JSON.stringify({ name: 'bad.docx', contentBase64: Buffer.from('not a zip archive').toString('base64') })
    });
    assert.equal(malformed.status, 400);
    assert.deepEqual(await malformed.json(), { error: 'DOCUMENT_MALFORMED' });

    const unsafeArchivePath = zipFixture({
      'word/document.xml': '<w:document xmlns:w="urn:word"><w:body/></w:document>',
      '../outside.txt': 'must not be extracted'
    });
    const unsafePathResponse = await app.request(route, {
      method: 'POST', headers,
      body: JSON.stringify({ name: 'unsafe-path.docx', contentBase64: Buffer.from(unsafeArchivePath).toString('base64') })
    });
    assert.equal(unsafePathResponse.status, 400);
    assert.deepEqual(await unsafePathResponse.json(), { error: 'DOCUMENT_MALFORMED' });

    const tooManyEntries = zipFixture(Object.fromEntries([
      ['word/document.xml', '<w:document xmlns:w="urn:word"><w:body/></w:document>'],
      ...Array.from({ length: 1_024 }, (_, index) => [`unused/part${index}.xml`, 'x'])
    ]));
    const entryLimitResponse = await app.request(route, {
      method: 'POST', headers,
      body: JSON.stringify({ name: 'too-many.docx', contentBase64: Buffer.from(tooManyEntries).toString('base64') })
    });
    assert.equal(entryLimitResponse.status, 413);
    assert.deepEqual(await entryLimitResponse.json(), { error: 'DOCUMENT_LIMIT_EXCEEDED' });

    const externalRelationship = zipFixture({
      'xl/workbook.xml': '<workbook xmlns:r="urn:rel"><sheets><sheet name="External" sheetId="1" r:id="rId1"/></sheets></workbook>',
      'xl/_rels/workbook.xml.rels': '<Relationships><Relationship Id="rId1" Target="https://example.invalid/private.xml" TargetMode="External"/></Relationships>',
      'xl/worksheets/sheet1.xml': `<worksheet>${'x'.repeat(9_000_000)}</worksheet>`
    });
    const external = await app.request(route, {
      method: 'POST', headers,
      body: JSON.stringify({ name: 'external.xlsx', contentBase64: Buffer.from(externalRelationship).toString('base64') })
    });
    assert.equal(external.status, 400);
    assert.deepEqual(await external.json(), { error: 'DOCUMENT_MALFORMED' });

    const doctypeDocx = zipFixture({
      'word/document.xml': '<!DOCTYPE root [<!ENTITY x SYSTEM "file:///private">]><w:document xmlns:w="urn:word"><w:body><w:p><w:r><w:t>&x;</w:t></w:r></w:p></w:body></w:document>'
    });
    const doctype = await app.request(route, {
      method: 'POST', headers,
      body: JSON.stringify({ name: 'doctype.docx', contentBase64: Buffer.from(doctypeDocx).toString('base64') })
    });
    assert.equal(doctype.status, 400);
    assert.deepEqual(await doctype.json(), { error: 'DOCUMENT_MALFORMED' });

    const expansion = zipFixture({ 'word/document.xml': `<w:document xmlns:w="urn:word"><w:body><w:p><w:r><w:t>${'A'.repeat(9_000_000)}</w:t></w:r></w:p></w:body></w:document>` });
    assert.ok(expansion.byteLength < 2_000_000, 'the compressed fixture should fit the API upload cap');
    const rejected = await app.request(route, {
      method: 'POST', headers,
      body: JSON.stringify({ name: 'bomb.docx', contentBase64: Buffer.from(expansion).toString('base64') })
    });
    assert.equal(rejected.status, 413);
    assert.deepEqual(await rejected.json(), { error: 'DOCUMENT_LIMIT_EXCEEDED' });

    const blank = await app.request(route, {
      method: 'POST', headers,
      body: JSON.stringify({ name: 'blank.pdf', contentBase64: Buffer.from(minimalPdf('')).toString('base64') })
    });
    assert.equal(blank.status, 200, await blank.clone().text());
    assert.deepEqual((await blank.json() as { document: { chunks: unknown[] } }).document.chunks, []);
  } finally { app.dispose(); store.close(); }
});

test('local OCR extracts PNG images and scanned PDF pages when Tesseract is installed', async t => {
  const { store, project, app, headers } = setup();
  try {
    const route = `/v1/projects/${project.id}/documents/parse`;
    const fixtures = ocrFixtures();
    for (const fixture of [
      { name: 'scan.png', bytes: fixtures.png, referenceKind: 'image', referenceNumber: 'image' },
      { name: 'scan.pdf', bytes: fixtures.pdf, referenceKind: 'page', referenceNumber: 'page' }
    ]) {
      const response = await app.request(route, {
        method: 'POST', headers,
        body: JSON.stringify({ name: fixture.name, contentBase64: Buffer.from(fixture.bytes).toString('base64') })
      });
      if (response.status === 422 && (await response.clone().json() as { error?: string }).error === 'DOCUMENT_OCR_UNAVAILABLE') {
        t.skip('local Tesseract or the PDF canvas renderer is unavailable');
        return;
      }
      assert.equal(response.status, 200, `${fixture.name}: ${await response.clone().text()}`);
      const result = await response.json() as { document: { chunks: Array<{ text: string; references: Array<Record<string, unknown>> }> } };
      assert.match(result.document.chunks.map(chunk => chunk.text).join('\n'), /ECHA LOCAL OCR 12345/, fixture.name);
      assert.ok(result.document.chunks.some(chunk => chunk.references.some(reference => reference.kind === fixture.referenceKind && reference[fixture.referenceNumber] === 1)));
    }
  } finally { app.dispose(); store.close(); }
});

test('cancelling image OCR stops the local parser child process', async t => {
  const fixtures = ocrFixtures();
  const controller = new AbortController();
  const parsing = parseDocument({ name: 'cancel.png', bytes: fixtures.png }, {}, controller.signal);
  const cancel = setTimeout(() => controller.abort(), 0);
  try {
    await parsing;
    assert.fail('aborted OCR should not return extracted content');
  } catch (error) {
    if (error instanceof DocumentIntelligenceError && error.code === 'DOCUMENT_OCR_UNAVAILABLE') {
      t.skip('local Tesseract is unavailable');
      return;
    }
    assert.ok(error instanceof DOMException && error.name === 'AbortError');
  } finally { clearTimeout(cancel); }
});
