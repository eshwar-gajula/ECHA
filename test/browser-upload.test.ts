import assert from 'node:assert/strict';
import { access, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { isAbsolute, relative, sep } from 'node:path';
import { test } from 'node:test';
import { browserMultipartEnvelopeMatches, browserMultipartRequestMatches, MAX_BROWSER_UPLOAD_BYTES, withStagedBrowserUpload,
  type BrowserMultipartExpectation, type BrowserUploadInput } from '../src/browser-upload.js';

function upload(overrides: Partial<BrowserUploadInput> = {}): BrowserUploadInput {
  return {
    fileName: 'sample.csv', mediaType: 'text/csv', bytes: Buffer.from('name,value\nECHA,1\n'),
    signal: new AbortController().signal, ...overrides
  };
}

test('browser upload staging exposes one bounded file during the action and removes it afterward', async () => {
  const content = Buffer.from('name,value\nECHA,1\n');
  let stagedPath = '';
  const result = await withStagedBrowserUpload(upload({ bytes: content }), async (path, signal) => {
    stagedPath = path;
    assert.equal(isAbsolute(path), true);
    const rel = relative(tmpdir(), path);
    assert.ok(rel && !rel.startsWith(`..${sep}`) && rel !== '..');
    assert.equal(signal.aborted, false);
    assert.deepEqual(await readFile(path), content);
    return 'uploaded';
  });

  assert.equal(result, 'uploaded');
  await assert.rejects(access(stagedPath));
});

test('browser upload staging rejects unsafe names, mismatched types, empty files, and oversized files before callback', async () => {
  let calls = 0;
  const useFile = async () => { calls += 1; return true; };
  for (const item of [
    upload({ fileName: '../sample.csv' }),
    upload({ fileName: 'C:\\private.csv' }),
    upload({ fileName: 'NUL.txt', mediaType: 'text/plain' }),
    upload({ fileName: 'secret.pdf', mediaType: 'text/plain' }),
    upload({ fileName: 'sample.csv', mediaType: 'application/octet-stream' as never }),
    upload({ bytes: new Uint8Array() }),
    upload({ bytes: new Uint8Array(MAX_BROWSER_UPLOAD_BYTES + 1) })
  ]) {
    await assert.rejects(withStagedBrowserUpload(item, useFile), /BROWSER_UPLOAD_/u);
  }
  assert.equal(calls, 0);
});

test('browser upload staging propagates cancellation and cleans the staged file', async () => {
  const controller = new AbortController();
  let stagedPath = '';
  await assert.rejects(withStagedBrowserUpload(upload({ signal: controller.signal }), async (path, signal) => {
    stagedPath = path;
    controller.abort();
    signal.throwIfAborted();
    return false;
  }), /BROWSER_UPLOAD_CANCELLED/u);
  await assert.rejects(access(stagedPath));

  const preCancelled = new AbortController();
  preCancelled.abort();
  let called = false;
  await assert.rejects(withStagedBrowserUpload(upload({ signal: preCancelled.signal }), async () => {
    called = true;
    return true;
  }), /BROWSER_UPLOAD_CANCELLED/u);
  assert.equal(called, false);
});

test('browser upload staging removes temporary data when the browser action fails', async () => {
  let stagedPath = '';
  await assert.rejects(withStagedBrowserUpload(upload(), async path => {
    stagedPath = path;
    assert.ok((await readFile(path)).byteLength > 0);
    throw new Error('sensitive callback detail');
  }), /BROWSER_UPLOAD_STAGING_FAILED/u);
  await assert.rejects(access(stagedPath));
});

function multipartBody(boundary: string, fieldName: string, fileName: string, mediaType: string, fileBytes: Uint8Array,
  extraPart?: string): Buffer {
  const filePart = Buffer.concat([
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${fieldName}"; filename="${fileName}"\r\nContent-Type: ${mediaType}\r\n\r\n`, 'ascii'),
    Buffer.from(fileBytes),
    Buffer.from('\r\n', 'ascii')
  ]);
  const extra = extraPart ? Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="extra"\r\n\r\n${extraPart}\r\n`, 'ascii') : Buffer.alloc(0);
  return Buffer.concat([filePart, extra, Buffer.from(`--${boundary}--\r\n`, 'ascii')]);
}

test('multipart approval accepts only the exact selected file and named field', () => {
  const boundary = 'echa-ExactBoundary_01';
  const bytes = Buffer.from('name,value\nECHA,1\n');
  const expected: BrowserMultipartExpectation = { fieldName: 'dataset', fileName: 'sample.csv', mediaType: 'text/csv', bytes };
  const body = multipartBody(boundary, expected.fieldName, expected.fileName, expected.mediaType, bytes);
  const contentType = `multipart/form-data; boundary=${boundary}`;

  assert.equal(browserMultipartRequestMatches(contentType, undefined, [{ bytes: body.toString('base64') }], expected), true);
  assert.equal(browserMultipartRequestMatches(`Multipart/Form-Data; boundary="${boundary}"`, body.toString('latin1'), undefined, expected), true);
  assert.equal(browserMultipartRequestMatches(contentType, undefined, [{ bytes: multipartBody(boundary, 'other', expected.fileName, expected.mediaType, bytes).toString('base64') }], expected), false);
  assert.equal(browserMultipartRequestMatches(contentType, undefined, [{ bytes: multipartBody(boundary, expected.fieldName, 'other.csv', expected.mediaType, bytes).toString('base64') }], expected), false);
  assert.equal(browserMultipartRequestMatches(contentType, undefined, [{ bytes: multipartBody(boundary, expected.fieldName, expected.fileName, 'text/plain', bytes).toString('base64') }], expected), false);
  assert.equal(browserMultipartRequestMatches(contentType, undefined, [{ bytes: multipartBody(boundary, expected.fieldName, expected.fileName, expected.mediaType, Buffer.from('changed')).toString('base64') }], expected), false);
});

test('multipart approval rejects added fields, malformed bodies, and oversized data', () => {
  const boundary = 'echa-boundary-02';
  const bytes = Buffer.from('%PDF-1.7\n\x00\xffbinary');
  const expected: BrowserMultipartExpectation = { fieldName: 'document', fileName: 'sample.pdf', mediaType: 'application/pdf', bytes };
  const contentType = `multipart/form-data; boundary=${boundary}`;
  const exact = multipartBody(boundary, expected.fieldName, expected.fileName, expected.mediaType, bytes);
  assert.equal(browserMultipartRequestMatches(contentType, undefined, [{ bytes: exact.toString('base64') }], expected), true);
  assert.equal(browserMultipartRequestMatches(contentType, undefined,
    [{ bytes: multipartBody(boundary, expected.fieldName, expected.fileName, expected.mediaType, bytes, 'unreviewed').toString('base64') }], expected), false);
  assert.equal(browserMultipartRequestMatches(contentType, 'not multipart', undefined, expected), false);
  assert.equal(browserMultipartRequestMatches(`multipart/form-data; boundary=${boundary}; charset=utf-8`, exact.toString('latin1'), undefined, expected), false);
  const oversized = Buffer.alloc(600 * 1024, 0x41);
  assert.equal(browserMultipartRequestMatches(contentType, undefined, [{ bytes: oversized.toString('base64') }], expected), false);
  assert.equal(browserMultipartRequestMatches(contentType, undefined, [{ bytes: '!!!!' }], expected), false);
});

test('multipart envelope accepts Chromium opaque file blobs only with one exact staged-file part', () => {
  const boundary = '----WebKitFormBoundaryEchaFixture01';
  const expected: BrowserMultipartExpectation = { fieldName: 'attachment', fileName: 'selected.pdf',
    mediaType: 'application/pdf', bytes: Buffer.from('%PDF-opaque-verified-by-selected-path') };
  const prefix = Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="attachment"; filename="selected.pdf"\r\nContent-Type: application/pdf\r\n\r\n`, 'ascii');
  const suffix = Buffer.from(`\r\n--${boundary}--\r\n`, 'ascii');
  const entries = [{ bytes: prefix.toString('base64') }, {}, { bytes: suffix.toString('base64') }];

  assert.equal(browserMultipartEnvelopeMatches(`multipart/form-data; boundary=${boundary}`, entries, expected), true);
  assert.equal(browserMultipartEnvelopeMatches(`multipart/form-data; boundary=${boundary}`,
    [{ bytes: Buffer.from(prefix.toString('ascii').replace('name="attachment"', 'name="other"')).toString('base64') },
      {}, { bytes: suffix.toString('base64') }], expected), false);
  assert.equal(browserMultipartEnvelopeMatches(`multipart/form-data; boundary=${boundary}`,
    [{ bytes: prefix.toString('base64') }, {}, { bytes: Buffer.from('\r\n--wrong--\r\n').toString('base64') }], expected), false);
  assert.equal(browserMultipartEnvelopeMatches(`multipart/form-data; boundary=${boundary}`,
    [{ bytes: prefix.toString('base64') }, {}, {}, { bytes: suffix.toString('base64') }], expected), false);
  assert.equal(browserMultipartEnvelopeMatches(`multipart/form-data; boundary=${boundary}`,
    [{ bytes: prefix.toString('base64') }, { bytes: Buffer.from('unexpected second part').toString('base64') },
      { bytes: suffix.toString('base64') }], expected), false);
});
