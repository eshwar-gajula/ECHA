import { taskReviewDraftKey, type TaskReviewDrafts } from './ui/task-review-drafts';

const STORAGE_KEY = 'echa.task-review-vault.v1';
const MAX_DRAFTS = 100;
const MAX_TEXT = 10_000;
const MAX_PLAIN_BYTES = 128_000;
const encoder = new TextEncoder();
type VaultStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
type Envelope = { version: 1; iv: number[]; ciphertext: number[] };
export type VaultUnlock = { status: 'empty' | 'restored'; drafts: TaskReviewDrafts } | { status: 'unavailable' | 'unreadable' | 'superseded' };

function validatedDrafts(value: unknown): TaskReviewDrafts {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid draft data');
  const entries = Object.entries(value);
  if (entries.length > MAX_DRAFTS) throw new Error('Too many drafts');
  const result: Record<string, string> = {};
  for (const [key, text] of entries) {
    const ids: unknown = JSON.parse(key);
    if (!Array.isArray(ids) || ids.length !== 2 || ids.some(id => typeof id !== 'string' || !id || id.length > 128 || /[\u0000-\u001f\u007f]/u.test(id)) ||
        key !== taskReviewDraftKey(ids[0] as string, ids[1] as string) || typeof text !== 'string' || !text || text.length > MAX_TEXT) throw new Error('Invalid draft');
    result[key] = text;
  }
  return result;
}

function bytes(value: unknown, min: number, max: number): Uint8Array<ArrayBuffer> {
  if (!Array.isArray(value) || value.length < min || value.length > max ||
      value.some(byte => !Number.isInteger(byte) || byte < 0 || byte > 255)) throw new Error('Invalid envelope');
  return Uint8Array.from(value as number[]);
}

/** Per-tab, opt-in recovery. The authenticated API token and derived key are never stored. */
export class TaskReviewVault {
  private key: CryptoKey | null = null;
  private enabled = false;
  private unreadable = false;
  private generation = 0;
  private writeVersion = 0;

  constructor(private readonly storage: VaultStorage, private readonly crypto: Crypto) {}

  /** Call only after the token has successfully authenticated with the local API. */
  async unlock(authenticatedToken: string): Promise<VaultUnlock> {
    const generation = ++this.generation;
    this.key = null;
    this.enabled = false;
    this.unreadable = false;
    if (authenticatedToken.length < 32) return { status: 'unavailable' };
    let stored: string | null;
    try { stored = this.storage.getItem(STORAGE_KEY); } catch { return { status: 'unavailable' }; }
    let derivedKey: CryptoKey | null = null;
    try {
      const material = await this.crypto.subtle.importKey('raw', encoder.encode(authenticatedToken), 'HKDF', false, ['deriveKey']);
      const key = await this.crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256',
        salt: encoder.encode('ECHA task review vault v1'), info: encoder.encode('per-tab review drafts') },
      material, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
      if (generation !== this.generation) return { status: 'superseded' };
      derivedKey = key;
      let drafts: TaskReviewDrafts = {};
      if (stored !== null) {
        if (stored.length > 8_000_000) throw new Error('Envelope too large');
        const envelope = JSON.parse(stored) as Partial<Envelope>;
        if (envelope.version !== 1) throw new Error('Unsupported envelope');
        const iv = bytes(envelope.iv, 12, 12);
        const ciphertext = bytes(envelope.ciphertext, 16, MAX_PLAIN_BYTES + 16);
        const plain = await this.crypto.subtle.decrypt({ name: 'AES-GCM', iv, additionalData: encoder.encode(STORAGE_KEY) }, key, ciphertext);
        drafts = validatedDrafts(JSON.parse(new TextDecoder().decode(plain)));
      }
      if (generation !== this.generation) return { status: 'superseded' };
      this.key = key;
      this.enabled = stored !== null;
      return { status: stored === null ? 'empty' : 'restored', drafts };
    } catch {
      if (generation !== this.generation) return { status: 'superseded' };
      // Preserve unreadable ciphertext until the user explicitly clears it.
      this.unreadable = stored !== null;
      this.key = derivedKey;
      return { status: !derivedKey || stored === null ? 'unavailable' : 'unreadable' };
    }
  }

  /** Explicit opt-in. Pass the complete current draft snapshot. */
  async enable(drafts: TaskReviewDrafts): Promise<boolean> {
    if (!this.key || this.unreadable) return false;
    this.enabled = true;
    return this.write(drafts, true);
  }

  /** Remove saved recovery data while retaining the current session's unlocked key. */
  disable(): boolean {
    ++this.writeVersion;
    this.enabled = false;
    try { this.storage.removeItem(STORAGE_KEY); this.unreadable = false; return true; } catch { return false; }
  }

  /** Save only after opt-in. A newer write or disconnect supersedes this write. */
  async save(drafts: TaskReviewDrafts): Promise<boolean> {
    if (!this.enabled) return false;
    return this.write(drafts, false);
  }

  private async write(drafts: TaskReviewDrafts, enable: boolean): Promise<boolean> {
    const key = this.key;
    if (!key) return false;
    const generation = this.generation;
    const version = ++this.writeVersion;
    try {
      const plain = encoder.encode(JSON.stringify(validatedDrafts(drafts)));
      if (plain.byteLength > MAX_PLAIN_BYTES) return false;
      const iv = this.crypto.getRandomValues(new Uint8Array(12));
      const ciphertext = await this.crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: encoder.encode(STORAGE_KEY) }, key, plain);
      if (generation !== this.generation || version !== this.writeVersion) return false;
      const envelope: Envelope = { version: 1, iv: Array.from(iv), ciphertext: Array.from(new Uint8Array(ciphertext)) };
      this.storage.setItem(STORAGE_KEY, JSON.stringify(envelope));
      if (enable) this.enabled = true;
      return true;
    } catch { return false; }
  }

  /** Synchronously invalidate pending crypto work and remove the tab's ciphertext. */
  clear(): boolean {
    this.lock();
    try { this.storage.removeItem(STORAGE_KEY); return true; } catch { return false; }
  }

  /** Invalidate this instance without removing a previously saved envelope. */
  lock(): void {
    ++this.generation;
    ++this.writeVersion;
    this.key = null;
    this.enabled = false;
    this.unreadable = false;
  }
}
