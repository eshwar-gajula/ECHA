import { constants } from 'node:fs';
import { lstat, open, realpath } from 'node:fs/promises';
import path from 'node:path';
import { redactSecrets } from './secret-redaction.js';

/** Results deliberately omit paths, content, secret values, and OS error messages. */
export type SecretFinding = 'credential-pattern' | 'configured-secret';
export type ScanFailure = 'invalid-path' | 'unavailable' | 'not-regular-file' | 'too-large' | 'unsupported-encoding' | 'changed';
export type FileSecretScan =
  | { index: number; status: 'clean' | 'finding'; findings: SecretFinding[] }
  | { index: number; status: 'unscanned'; reason: ScanFailure };

export interface SecretScanOptions {
  /** Known values must come from the caller's secret store and must never be logged. */
  knownSecrets?: readonly string[];
  maxFileBytes?: number;
}

const DEFAULT_BYTES = 1024 * 1024;
const MAX_BYTES = 8 * 1024 * 1024;
const MAX_FILES = 256;

function validateOptions(options: SecretScanOptions): { maxFileBytes: number; knownSecrets: readonly string[] } {
  const maxFileBytes = options.maxFileBytes ?? DEFAULT_BYTES;
  const knownSecrets = options.knownSecrets ?? [];
  if (!Number.isSafeInteger(maxFileBytes) || maxFileBytes < 1 || maxFileBytes > MAX_BYTES ||
      !Array.isArray(knownSecrets) || knownSecrets.length > 128 ||
      knownSecrets.some(value => typeof value !== 'string' || value.length < 8 || value.length > 4096)) {
    throw new Error('INVALID_SECRET_SCAN_OPTIONS');
  }
  return { maxFileBytes, knownSecrets };
}

/** Detect recognizable credentials and exact caller-supplied secrets without returning matches. */
export function scanSecretText(text: string, options: SecretScanOptions = {}): SecretFinding[] {
  const { maxFileBytes, knownSecrets } = validateOptions(options);
  if (Buffer.byteLength(text, 'utf8') > maxFileBytes) throw new Error('SECRET_SCAN_TOO_LARGE');
  const findings: SecretFinding[] = [];
  if (redactSecrets(text) !== text) findings.push('credential-pattern');
  if (knownSecrets.some(secret => text.includes(secret))) findings.push('configured-secret');
  return findings;
}

function contained(root: string, candidate: string): boolean {
  const relative = path.relative(root, candidate);
  return relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
}

/** Scan an explicit list of root-relative text files. A caller must treat any unscanned result as incomplete coverage. */
export async function scanSecretFiles(root: string, files: readonly string[], options: SecretScanOptions = {}): Promise<FileSecretScan[]> {
  const validated = validateOptions(options);
  if (!Array.isArray(files) || files.length > MAX_FILES) throw new Error('INVALID_SECRET_SCAN_FILES');
  let rootPath: string;
  try { rootPath = await realpath(root); } catch { return files.map((_, index) => ({ index, status: 'unscanned', reason: 'unavailable' })); }
  const results: FileSecretScan[] = [];
  for (const [index, file] of files.entries()) {
    if (typeof file !== 'string' || !file || file.includes('\0') || file.includes(':') || path.isAbsolute(file) ||
        path.win32.isAbsolute(file) || file.split(/[\\/]/u).some(part => part === '..' || part === '')) {
      results.push({ index, status: 'unscanned', reason: 'invalid-path' });
      continue;
    }
    const candidate = path.resolve(rootPath, file);
    if (!contained(rootPath, candidate)) {
      results.push({ index, status: 'unscanned', reason: 'invalid-path' });
      continue;
    }
    try {
      // Reject links in every component, including junctions on Windows.
      let current = rootPath;
      let linked = false;
      for (const component of path.relative(rootPath, candidate).split(path.sep)) {
        current = path.join(current, component);
        if ((await lstat(current)).isSymbolicLink()) { linked = true; break; }
      }
      if (linked || !contained(rootPath, await realpath(candidate))) {
        results.push({ index, status: 'unscanned', reason: 'invalid-path' });
        continue;
      }
      // Avoid opening pipes and devices, which may block before a handle can be inspected.
      const initial = await lstat(candidate);
      if (!initial.isFile()) {
        results.push({ index, status: 'unscanned', reason: 'not-regular-file' }); continue;
      }
      // A hard link can name a file outside the workspace without appearing as a symlink.
      // Reject multiply linked files before opening them and recheck the opened handle.
      if (initial.nlink !== 1) {
        results.push({ index, status: 'unscanned', reason: 'invalid-path' }); continue;
      }
      const handle = await open(candidate, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
      try {
        const before = await handle.stat();
        if (!before.isFile()) { results.push({ index, status: 'unscanned', reason: 'not-regular-file' }); continue; }
        if (before.nlink !== 1 || initial.dev !== before.dev || initial.ino !== before.ino) {
          results.push({ index, status: 'unscanned', reason: 'changed' }); continue;
        }
        if (before.size > validated.maxFileBytes) { results.push({ index, status: 'unscanned', reason: 'too-large' }); continue; }
        const buffer = Buffer.alloc(Math.min(before.size + 1, validated.maxFileBytes + 1));
        let length = 0;
        while (length < buffer.length) {
          const read = await handle.read(buffer, length, buffer.length - length, null);
          if (!read.bytesRead) break;
          length += read.bytesRead;
        }
        const after = await handle.stat();
        const named = await lstat(candidate);
        if (length > validated.maxFileBytes) { results.push({ index, status: 'unscanned', reason: 'too-large' }); continue; }
        if (length !== before.size || before.size !== after.size || before.mtimeMs !== after.mtimeMs ||
            before.ctimeMs !== after.ctimeMs || after.nlink !== 1 || named.nlink !== 1 ||
            before.dev !== named.dev || before.ino !== named.ino || named.isSymbolicLink() ||
            !contained(rootPath, await realpath(candidate))) {
          results.push({ index, status: 'unscanned', reason: 'changed' }); continue;
        }
        let content: string;
        try {
          content = new TextDecoder('utf-8', { fatal: true }).decode(buffer.subarray(0, length));
          if (content.includes('\0')) throw new Error();
        } catch { results.push({ index, status: 'unscanned', reason: 'unsupported-encoding' }); continue; }
        const findings = scanSecretText(content, validated);
        results.push({ index, status: findings.length ? 'finding' : 'clean', findings });
      } finally { await handle.close(); }
    } catch { results.push({ index, status: 'unscanned', reason: 'unavailable' }); }
  }
  return results;
}
