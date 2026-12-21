import { randomBytes } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { extname, isAbsolute, join } from 'node:path';

export const MAX_BROWSER_DOWNLOAD_BYTES = 512 * 1024;
export const BROWSER_DOWNLOAD_TTL_MS = 5 * 60_000;
export type BrowserDownloadMediaType = 'text/plain' | 'text/csv' | 'application/json' | 'application/pdf';
export type BrowserDownloadAction = { kind: 'download-link'; anchorId: string; destinationUrl: string; fileName: string;
  mediaType: BrowserDownloadMediaType; maxBytes: number };
export type BrowserDownloadedFile = { fileName: string; mediaType: BrowserDownloadMediaType; bytes: Buffer };
export type BrowserDownloadReceipt = { id: string; fileName: string; mediaType: BrowserDownloadMediaType;
  byteLength: number; expiresAt: string };

const EXTENSION_TYPES: Readonly<Record<string, BrowserDownloadMediaType>> = {
  '.txt': 'text/plain', '.csv': 'text/csv', '.json': 'application/json', '.pdf': 'application/pdf'
};
const SAFE_FILE_NAME = /^[A-Za-z0-9][A-Za-z0-9 _().-]{0,119}\.(?:txt|csv|json|pdf)$/iu;
const WINDOWS_RESERVED_NAME = /^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)/iu;
const DOWNLOAD_ID = /^[A-Za-z0-9_-]{43}$/u;
const MAX_VAULT_ENTRIES = 16;
const MAX_VAULT_BYTES = 8 * 1024 * 1024;

export function browserDownloadMetadataAllowed(fileName: unknown, mediaType: unknown, byteLength: unknown):
  boolean {
  return typeof fileName === 'string' && fileName.length <= 128 && Buffer.byteLength(fileName, 'utf8') <= 200 &&
    SAFE_FILE_NAME.test(fileName) && !fileName.includes('/') && !fileName.includes('\\') &&
    !WINDOWS_RESERVED_NAME.test(fileName) && typeof mediaType === 'string' &&
    EXTENSION_TYPES[extname(fileName).toLowerCase()] === mediaType && typeof byteLength === 'number' &&
    Number.isSafeInteger(byteLength) && byteLength > 0 && byteLength <= MAX_BROWSER_DOWNLOAD_BYTES;
}

/** Keeps browser response files in a private, random directory for the callback lifetime only. */
export async function withStagedBrowserDownload<T>(file: BrowserDownloadedFile, signal: AbortSignal,
  useFile: (absolutePath: string, signal: AbortSignal) => Promise<T>): Promise<T> {
  if (!browserDownloadMetadataAllowed(file.fileName, file.mediaType, file.bytes?.byteLength) ||
      !(file.bytes instanceof Uint8Array) || !(signal instanceof AbortSignal)) {
    throw new Error('BROWSER_DOWNLOAD_NOT_ALLOWED');
  }
  let directory: string | undefined;
  let stagedBytes: Buffer | undefined;
  try {
    signal.throwIfAborted();
    directory = await mkdtemp(join(tmpdir(), 'echa-browser-download-'));
    signal.throwIfAborted();
    const path = join(directory, file.fileName);
    if (!isAbsolute(path)) throw new Error('BROWSER_DOWNLOAD_STAGING_FAILED');
    stagedBytes = Buffer.from(file.bytes);
    await writeFile(path, stagedBytes, { flag: 'wx', mode: 0o600, signal });
    signal.throwIfAborted();
    const result = await useFile(path, signal);
    signal.throwIfAborted();
    return result;
  } catch (error) {
    if (signal.aborted) throw new Error('BROWSER_DOWNLOAD_CANCELLED');
    if (error instanceof Error && /^BROWSER_DOWNLOAD_[A-Z_]+$/u.test(error.message)) throw error;
    throw new Error('BROWSER_DOWNLOAD_STAGING_FAILED');
  } finally {
    stagedBytes?.fill(0);
    if (directory) {
      try { await rm(directory, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }); }
      catch { throw new Error('BROWSER_DOWNLOAD_CLEANUP_FAILED'); }
    }
  }
}

export async function readStagedBrowserDownload(file: BrowserDownloadedFile, signal: AbortSignal): Promise<BrowserDownloadedFile> {
  let readback: Buffer | undefined;
  try {
    const result = await withStagedBrowserDownload(file, signal, async path => {
      signal.throwIfAborted();
      const bytes = await readFile(path, { signal });
      readback = bytes;
      if (bytes.byteLength !== file.bytes.byteLength || bytes.byteLength > MAX_BROWSER_DOWNLOAD_BYTES) {
        bytes.fill(0);
        readback = undefined;
        throw new Error('BROWSER_DOWNLOAD_SIZE_INVALID');
      }
      return { fileName: file.fileName, mediaType: file.mediaType, bytes };
    });
    readback = undefined;
    return result;
  } catch (error) {
    readback?.fill(0);
    throw error;
  }
}

type VaultEntry = { projectId: string; taskId: string; fileName: string; mediaType: BrowserDownloadMediaType;
  bytes: Buffer; expiresAt: number };

/** Process-memory, short-lived, project/task-scoped and one-use download handoff. */
export class BrowserDownloadVault {
  private readonly entries = new Map<string, VaultEntry>();
  private totalBytes = 0;
  private expiryTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(private readonly ttlMs = BROWSER_DOWNLOAD_TTL_MS, private readonly now: () => number = () => Date.now()) {
    if (!Number.isSafeInteger(ttlMs) || ttlMs < 1 || ttlMs > BROWSER_DOWNLOAD_TTL_MS) {
      throw new Error('INVALID_BROWSER_DOWNLOAD_TTL');
    }
  }

  issue(projectId: string, taskId: string, file: BrowserDownloadedFile): BrowserDownloadReceipt | undefined {
    this.prune();
    if (!projectId || !taskId || !browserDownloadMetadataAllowed(file.fileName, file.mediaType, file.bytes.byteLength) ||
        this.entries.size >= MAX_VAULT_ENTRIES || this.totalBytes + file.bytes.byteLength > MAX_VAULT_BYTES) return undefined;
    const id = randomBytes(32).toString('base64url');
    const expiresAt = this.now() + this.ttlMs;
    const bytes = Buffer.from(file.bytes);
    this.entries.set(id, { projectId, taskId, fileName: file.fileName, mediaType: file.mediaType, bytes, expiresAt });
    this.totalBytes += bytes.byteLength;
    this.scheduleExpiry();
    return { id, fileName: file.fileName, mediaType: file.mediaType, byteLength: bytes.byteLength,
      expiresAt: new Date(expiresAt).toISOString() };
  }

  consume(projectId: string, taskId: string, id: string): BrowserDownloadedFile | undefined {
    this.prune();
    if (!DOWNLOAD_ID.test(id)) return undefined;
    const entry = this.entries.get(id);
    if (!entry || entry.projectId !== projectId || entry.taskId !== taskId) return undefined;
    this.entries.delete(id);
    this.totalBytes -= entry.bytes.byteLength;
    const bytes = Buffer.from(entry.bytes);
    entry.bytes.fill(0);
    this.scheduleExpiry();
    return { fileName: entry.fileName, mediaType: entry.mediaType, bytes };
  }

  revoke(projectId: string, taskId: string, id: string): boolean {
    const entry = this.entries.get(id);
    if (!entry || entry.projectId !== projectId || entry.taskId !== taskId) return false;
    this.entries.delete(id);
    this.totalBytes -= entry.bytes.byteLength;
    entry.bytes.fill(0);
    this.scheduleExpiry();
    return true;
  }

  dispose(): void {
    if (this.expiryTimer) clearTimeout(this.expiryTimer);
    this.expiryTimer = undefined;
    for (const entry of this.entries.values()) entry.bytes.fill(0);
    this.entries.clear();
    this.totalBytes = 0;
  }

  /** Erase expired downloads even when no further requests reach the vault. */
  private scheduleExpiry(): void {
    if (this.expiryTimer) clearTimeout(this.expiryTimer);
    this.expiryTimer = undefined;
    if (!this.entries.size) return;
    let earliest = Infinity;
    for (const entry of this.entries.values()) earliest = Math.min(earliest, entry.expiresAt);
    this.expiryTimer = setTimeout(() => {
      this.expiryTimer = undefined;
      this.prune();
      this.scheduleExpiry();
    }, Math.max(1, earliest - this.now()));
    // Expiring temporary data must not keep the service alive during shutdown.
    this.expiryTimer.unref();
  }

  private prune(): void {
    const now = this.now();
    for (const [id, entry] of this.entries) {
      if (entry.expiresAt <= now) {
        this.entries.delete(id);
        this.totalBytes -= entry.bytes.byteLength;
        entry.bytes.fill(0);
      }
    }
  }
}
