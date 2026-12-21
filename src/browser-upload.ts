import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { extname, isAbsolute, join } from 'node:path';

export const MAX_BROWSER_UPLOAD_BYTES = 512 * 1024;
export const MAX_BROWSER_UPLOAD_BASE64_CHARACTERS = Math.ceil(MAX_BROWSER_UPLOAD_BYTES / 3) * 4;

export type BrowserUploadMediaType = 'text/plain' | 'text/csv' | 'application/json' | 'application/pdf';

export type BrowserUploadInput = {
  fileName: string;
  mediaType: BrowserUploadMediaType;
  bytes: Uint8Array;
  signal: AbortSignal;
};

export type BrowserMultipartExpectation = {
  fieldName: string;
  fileName: string;
  mediaType: BrowserUploadMediaType;
  bytes: Uint8Array;
};

const EXTENSION_TYPES: Readonly<Record<string, BrowserUploadMediaType>> = {
  '.txt': 'text/plain',
  '.csv': 'text/csv',
  '.json': 'application/json',
  '.pdf': 'application/pdf'
};

const SAFE_FILE_NAME = /^[A-Za-z0-9][A-Za-z0-9 _().-]{0,119}\.(?:txt|csv|json|pdf)$/iu;
const WINDOWS_RESERVED_NAME = /^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)/iu;
const SAFE_FIELD_NAME = /^[A-Za-z][A-Za-z0-9_.:-]{0,63}$/u;
const MAX_BROWSER_MULTIPART_OVERHEAD_BYTES = 8 * 1024;
const MAX_BROWSER_MULTIPART_BYTES = MAX_BROWSER_UPLOAD_BYTES + MAX_BROWSER_MULTIPART_OVERHEAD_BYTES;

export function browserUploadMetadataAllowed(fileName: unknown, mediaType: unknown, byteLength: unknown):
  boolean {
  if (typeof fileName !== 'string' || fileName.length > 128 || Buffer.byteLength(fileName, 'utf8') > 200 ||
      !SAFE_FILE_NAME.test(fileName) || fileName.includes('/') || fileName.includes('\\') ||
      WINDOWS_RESERVED_NAME.test(fileName) || typeof mediaType !== 'string' ||
      EXTENSION_TYPES[extname(fileName).toLowerCase()] !== mediaType || typeof byteLength !== 'number' ||
      !Number.isSafeInteger(byteLength) || byteLength < 1 || byteLength > MAX_BROWSER_UPLOAD_BYTES) return false;
  return true;
}

/** Strictly decode canonical base64 and reject payloads above the browser transfer limit. */
export function decodeBrowserUploadBase64(value: unknown): Buffer {
  if (typeof value !== 'string' || value.length < 4 || value.length > MAX_BROWSER_UPLOAD_BASE64_CHARACTERS ||
      !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/u.test(value)) {
    throw new Error('BROWSER_UPLOAD_ENCODING_INVALID');
  }
  const bytes = Buffer.from(value, 'base64');
  if (bytes.byteLength < 1 || bytes.byteLength > MAX_BROWSER_UPLOAD_BYTES || bytes.toString('base64') !== value) {
    bytes.fill(0);
    throw new Error('BROWSER_UPLOAD_ENCODING_INVALID');
  }
  return bytes;
}

function multipartBoundary(contentType: unknown): string | undefined {
  if (typeof contentType !== 'string' || contentType.length > 200) return undefined;
  const match = /^multipart\/form-data;\s*boundary=(?:"([A-Za-z0-9'()+_,./:=?-]{1,70})"|([A-Za-z0-9'()+_,./:=?-]{1,70}))$/iu.exec(contentType);
  return match?.[1] ?? match?.[2];
}

function requestBodyBytes(postData: unknown, postDataEntries: unknown): Buffer | undefined {
  if (Array.isArray(postDataEntries)) {
    if (postDataEntries.length < 1 || postDataEntries.length > 16) return undefined;
    const chunks: Buffer[] = [];
    let totalBytes = 0;
    try {
      for (const entry of postDataEntries) {
        if (!entry || typeof entry !== 'object' || Array.isArray(entry) ||
            typeof (entry as Record<string, unknown>).bytes !== 'string') return undefined;
        const encoded = (entry as { bytes: string }).bytes;
        if (encoded.length < 4 || encoded.length > Math.ceil(MAX_BROWSER_MULTIPART_BYTES / 3) * 4 ||
            encoded.length % 4 !== 0 ||
            !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/u.test(encoded)) return undefined;
        const chunk = Buffer.from(encoded, 'base64');
        if (chunk.byteLength < 1 || chunk.toString('base64') !== encoded) {
          chunk.fill(0);
          return undefined;
        }
        totalBytes += chunk.byteLength;
        if (totalBytes > MAX_BROWSER_MULTIPART_BYTES) {
          chunk.fill(0);
          return undefined;
        }
        chunks.push(chunk);
      }
      return Buffer.concat(chunks, totalBytes);
    } finally {
      for (const chunk of chunks) chunk.fill(0);
    }
  }
  if (typeof postData !== 'string' || postData.length < 1 ||
      postData.length > MAX_BROWSER_MULTIPART_BYTES) return undefined;
  const bytes = Buffer.from(postData, 'utf8');
  if (bytes.byteLength > MAX_BROWSER_MULTIPART_BYTES) {
    bytes.fill(0);
    return undefined;
  }
  return bytes;
}

/**
 * Verify the exact multipart bytes Chromium is about to send. This accepts one
 * file part only; page scripts cannot add fields, replace the selected file, or
 * turn the reviewed upload into a different local request.
 */
export function browserMultipartRequestMatches(contentType: unknown, postData: unknown, postDataEntries: unknown,
  expected: BrowserMultipartExpectation): boolean {
  const boundary = multipartBoundary(contentType);
  if (!boundary || !SAFE_FIELD_NAME.test(expected.fieldName) ||
      !browserUploadMetadataAllowed(expected.fileName, expected.mediaType, expected.bytes.byteLength)) return false;
  const body = requestBodyBytes(postData, postDataEntries);
  if (!body) return false;
  const expectedBytes = Buffer.from(expected.bytes);
  try {
    const opening = Buffer.from(`--${boundary}\r\n`, 'ascii');
    const headerEnd = body.indexOf(Buffer.from('\r\n\r\n', 'ascii'));
    if (headerEnd < opening.byteLength || !body.subarray(0, opening.byteLength).equals(opening) ||
        headerEnd - opening.byteLength > 2048) return false;
    const headerBytes = body.subarray(opening.byteLength, headerEnd);
    if (headerBytes.some(byte => byte > 0x7f || byte === 0)) return false;
    const headers = headerBytes.toString('ascii').split('\r\n');
    if (headers.length !== 2) return false;
    const disposition = headers.find(header => /^content-disposition:/iu.test(header));
    const media = headers.find(header => /^content-type:/iu.test(header));
    const dispositionMatch = disposition?.match(/^content-disposition:\s*form-data;\s*name="([A-Za-z][A-Za-z0-9_.:-]{0,63})";\s*filename="([A-Za-z0-9][A-Za-z0-9 _().-]{0,119}\.(?:txt|csv|json|pdf))"$/iu);
    const mediaValue = media?.replace(/^content-type:\s*/iu, '').trim().toLowerCase();
    if (!dispositionMatch || dispositionMatch[1] !== expected.fieldName || dispositionMatch[2] !== expected.fileName ||
        mediaValue !== expected.mediaType) return false;

    const contentStart = headerEnd + 4;
    const closing = Buffer.from(`\r\n--${boundary}--\r\n`, 'ascii');
    const closingIndex = body.lastIndexOf(closing);
    if (closingIndex < contentStart || closingIndex + closing.byteLength !== body.byteLength) return false;
    const nextPart = body.indexOf(Buffer.from(`\r\n--${boundary}`, 'ascii'), contentStart);
    if (nextPart !== closingIndex) return false;
    const uploaded = body.subarray(contentStart, closingIndex);
    return uploaded.byteLength === expectedBytes.byteLength && uploaded.equals(expectedBytes);
  } finally {
    body.fill(0);
    expectedBytes.fill(0);
  }
}

/**
 * Chromium omits a local file's bytes from Fetch.Request.postDataEntries and
 * represents the file stream as an empty entry. Use this only after the caller
 * has independently bound that stream to the staged File object and suppressed
 * page formdata handlers. This validates the complete one-file multipart envelope.
 */
export function browserMultipartEnvelopeMatches(contentType: unknown, postDataEntries: unknown,
  expected: BrowserMultipartExpectation): boolean {
  const boundary = multipartBoundary(contentType);
  if (!boundary || !Array.isArray(postDataEntries) || postDataEntries.length !== 3 ||
      !SAFE_FIELD_NAME.test(expected.fieldName) ||
      !browserUploadMetadataAllowed(expected.fileName, expected.mediaType, expected.bytes.byteLength)) return false;
  const first = postDataEntries[0];
  const omittedFile = postDataEntries[1];
  const last = postDataEntries[2];
  if (!first || typeof first !== 'object' || Array.isArray(first) ||
      Object.keys(first).length !== 1 || typeof (first as Record<string, unknown>).bytes !== 'string' ||
      !omittedFile || typeof omittedFile !== 'object' || Array.isArray(omittedFile) || Object.keys(omittedFile).length !== 0 ||
      !last || typeof last !== 'object' || Array.isArray(last) ||
      Object.keys(last).length !== 1 || typeof (last as Record<string, unknown>).bytes !== 'string') return false;

  const decode = (value: string): Buffer | undefined => {
    if (value.length < 4 || value.length > Math.ceil(MAX_BROWSER_MULTIPART_BYTES / 3) * 4 || value.length % 4 !== 0 ||
        !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/u.test(value)) return undefined;
    const bytes = Buffer.from(value, 'base64');
    if (!bytes.byteLength || bytes.toString('base64') !== value) {
      bytes.fill(0);
      return undefined;
    }
    return bytes;
  };
  const prefix = decode((first as { bytes: string }).bytes);
  const suffix = decode((last as { bytes: string }).bytes);
  if (!prefix || !suffix) {
    prefix?.fill(0);
    suffix?.fill(0);
    return false;
  }
  try {
    if (prefix.byteLength + suffix.byteLength > MAX_BROWSER_MULTIPART_OVERHEAD_BYTES) return false;
    const opening = Buffer.from(`--${boundary}\r\n`, 'ascii');
    const headerEndMarker = Buffer.from('\r\n\r\n', 'ascii');
    const headerEnd = prefix.indexOf(headerEndMarker);
    if (headerEnd < opening.byteLength || headerEnd + headerEndMarker.byteLength !== prefix.byteLength ||
        !prefix.subarray(0, opening.byteLength).equals(opening)) return false;
    const headerBytes = prefix.subarray(opening.byteLength, headerEnd);
    if (headerBytes.some(byte => byte > 0x7f || byte === 0)) return false;
    const headers = headerBytes.toString('ascii').split('\r\n');
    if (headers.length !== 2) return false;
    const disposition = headers.find(header => /^content-disposition:/iu.test(header));
    const media = headers.find(header => /^content-type:/iu.test(header));
    const dispositionMatch = disposition?.match(/^content-disposition:\s*form-data;\s*name="([A-Za-z][A-Za-z0-9_.:-]{0,63})";\s*filename="([A-Za-z0-9][A-Za-z0-9 _().-]{0,119}\.(?:txt|csv|json|pdf))"$/iu);
    const mediaValue = media?.replace(/^content-type:\s*/iu, '').trim().toLowerCase();
    const closing = Buffer.from(`\r\n--${boundary}--\r\n`, 'ascii');
    return Boolean(dispositionMatch && dispositionMatch[1] === expected.fieldName &&
      dispositionMatch[2] === expected.fileName && mediaValue === expected.mediaType && suffix.equals(closing));
  } finally {
    prefix.fill(0);
    suffix.fill(0);
  }
}

function validateUpload(input: BrowserUploadInput): void {
  if (!browserUploadMetadataAllowed(input.fileName, input.mediaType, input.bytes?.byteLength)) {
    throw new Error('BROWSER_UPLOAD_FILENAME_INVALID');
  }
  if (!(input.bytes instanceof Uint8Array)) throw new Error('BROWSER_UPLOAD_SIZE_INVALID');
  if (!(input.signal instanceof AbortSignal)) throw new Error('BROWSER_UPLOAD_SIGNAL_REQUIRED');
}

/** Stage one user-selected file only for the duration of a reviewed local browser action. */
export async function withStagedBrowserUpload<T>(
  input: BrowserUploadInput,
  useFile: (absolutePath: string, signal: AbortSignal) => Promise<T>
): Promise<T> {
  validateUpload(input);
  let directory: string | undefined;
  let stagedBytes: Buffer | undefined;
  try {
    input.signal.throwIfAborted();
    directory = await mkdtemp(join(tmpdir(), 'echa-browser-upload-'));
    input.signal.throwIfAborted();
    const absolutePath = join(directory, input.fileName);
    if (!isAbsolute(absolutePath)) throw new Error('BROWSER_UPLOAD_STAGING_FAILED');
    stagedBytes = Buffer.from(input.bytes);
    await writeFile(absolutePath, stagedBytes, { flag: 'wx', mode: 0o600, signal: input.signal });
    input.signal.throwIfAborted();
    const result = await useFile(absolutePath, input.signal);
    input.signal.throwIfAborted();
    return result;
  } catch (error) {
    if (input.signal.aborted) throw new Error('BROWSER_UPLOAD_CANCELLED');
    if (error instanceof Error && /^BROWSER_UPLOAD_[A-Z_]+$/u.test(error.message)) throw error;
    throw new Error('BROWSER_UPLOAD_STAGING_FAILED');
  } finally {
    stagedBytes?.fill(0);
    if (directory) {
      try {
        await rm(directory, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
      } catch {
        throw new Error('BROWSER_UPLOAD_CLEANUP_FAILED');
      }
    }
  }
}
