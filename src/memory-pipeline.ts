import type { MemoryCaptureCandidate, Store } from './storage.js';
import { createHash } from 'node:crypto';
import { redactSecrets } from './secret-redaction.js';

const sensitiveContent = /\b(?:password|passcode|credential|secret|api[\s_-]*key|access[\s_-]*token|refresh[\s_-]*token|private[\s_-]*key|social security|ssn|credit card|cvv|one[-\s]*time code|recovery code|bearer token)\b|\bsk-[a-z0-9_-]{8,}\b|-----BEGIN [A-Z ]*PRIVATE KEY-----|\b\d{3}-\d{2}-\d{4}\b/i;
const transientContent = /\b(?:today|tomorrow|right now|for now|this task|one[-\s]*time|temporarily|just this once|until (?:today|tomorrow|further notice))\b/i;

function preferenceKey(content: string): string {
  if (/\b(?:concise|brief|short|detailed|thorough|verbose|verbosity|answer length|response style|replies)\b/i.test(content)) {
    // A preference for code reviews should not supersede one for research.
    // Keep the unqualified key stable for existing general preferences.
    const context = /\b(for|when|while|in|on)\s+(.+)$/iu.exec(content);
    if (!context) return 'response-style';
    const scope = `${context[1]} ${context[2]}`.normalize('NFKC').toLocaleLowerCase('und').replace(/\s+/gu, ' ').trim();
    return `response-style:${boundedKey(scope, 100)}`;
  }
  if (/\b(?:dark|light|theme|colour|color scheme)\b/i.test(content)) return 'theme';
  if (/\b(?:timezone|time zone)\b/i.test(content)) return 'timezone';
  if (/\b(?:language|english|hindi|spanish|french)\b/i.test(content)) return 'language';
  if (/\b(?:typescript|javascript|python|rust|golang|java|c#)\b/i.test(content)) return 'programming-language';
  if (/\b(?:visual studio code|vs code|vscode|jetbrains|neovim|vim)\b/i.test(content)) return 'editor';
  if (/\b(?:local|cloud) inference\b/i.test(content)) return 'inference-mode';
  const words = content.toLocaleLowerCase().match(/[\p{L}\p{N}]{2,}/gu) ?? [];
  return `topic:${boundedKey(words.slice(0, 2).join('-') || 'general', 110)}`;
}

function boundedKey(value: string, maxLength: number): string {
  return value.length <= maxLength ? value : `sha256:${createHash('sha256').update(value).digest('hex')}`;
}

function technologyKey(type: MemoryCaptureCandidate['type'], content: string): string {
  const lower = content.toLocaleLowerCase();
  const prefix = type === 'decision' ? 'decision' : 'project';
  if (/\b(?:react|vue|angular|svelte|next\.js|vite|remix)\b/i.test(lower)) return `${prefix}:frontend-framework`;
  if (/\b(?:typescript|javascript|rust|python|golang|java|c#)\b/i.test(lower)) return `${prefix}:implementation-language`;
  if (/\b(?:sqlite|postgres(?:ql)?|mysql|mariadb|mongodb|redis)\b/i.test(lower)) return `${prefix}:database`;
  if (/\b(?:windows|linux|macos|android|ios)\b/i.test(lower)) return `${prefix}:platform`;
  if (/\b(?:docker|kubernetes|tauri|electron)\b/i.test(lower)) return `${prefix}:runtime`;
  const words = lower.match(/[\p{L}\p{N}]{2,}/gu) ?? [];
  return `${prefix}:topic:${boundedKey(words.slice(0, 2).join('-') || 'general', 110)}`;
}

function splitStatements(content: string): string[] {
  return content.replace(/\r\n?/g, '\n').split(/\n+|(?<=[.!?])\s+/u)
    .map(statement => statement.trim().replace(/^[\s"'`]+|[\s"'`.,;:]+$/g, ''))
    .filter(Boolean);
}

export function analyzeMemoryMessage(content: string): { candidates: MemoryCaptureCandidate[]; reason?: string } {
  // Reject the whole message when a recognized credential appears anywhere,
  // including a standalone token in an otherwise eligible preference.
  if (sensitiveContent.test(content) || redactSecrets(content) !== content) return { candidates: [], reason: 'sensitive' };
  const byKey = new Map<string, MemoryCaptureCandidate>();
  let excludedAsTransient = false;
  for (const rawStatement of splitStatements(content)) {
    const statement = rawStatement.replace(/^remember that\s+/i, '');
    if (transientContent.test(statement)) { excludedAsTransient = true; continue; }
    let match = statement.match(/^(?:i\s+prefer|i\s+usually\s+use|my\s+preferred(?:\s+[\p{L}-]+){0,3}\s+is|please\s+default\s+to)\s+(.{3,240})$/iu);
    let type: MemoryCaptureCandidate['type'] | undefined;
    let value: string | undefined;
    let confidence = rawStatement !== statement ? 0.98 : 0.9;
    if (match) {
      type = 'preference'; value = match[1];
    } else {
      match = statement.match(/^(?:this\s+project|our\s+project|for\s+this\s+project)\s+(?:(?:we\s+)?(?:use|uses|is\s+built\s+with|runs\s+on|stores\s+data\s+in|targets))\s+(.{2,240})$/iu);
      if (match) { type = 'project'; value = match[1]; confidence = 0.86; }
      else {
        match = statement.match(/^we\s+decided\s+to\s+use\s+(.{2,240})$/iu);
        if (match) { type = 'decision'; value = match[1]; confidence = 0.92; }
      }
    }
    if (!type || !value) continue;
    const clean = value.replace(/\s+/g, ' ').replace(/[.!?]+$/g, '').trim();
    if (clean.length < 4 || clean.length > 500) continue;
    const key = type === 'preference' ? preferenceKey(clean) : technologyKey(type, clean);
    byKey.set(`${type}:${key}`, { content: clean, key, type, confidence });
  }
  const candidates = [...byKey.values()];
  return candidates.length ? { candidates } : { candidates, reason: excludedAsTransient ? 'transient' : 'no-eligible-memory' };
}

export function extractMemoryCandidates(content: string): MemoryCaptureCandidate[] {
  return analyzeMemoryMessage(content).candidates;
}

/** A bounded durable queue for consented, deterministic project-memory extraction. */
export class MemoryPipeline {
  private active: Promise<void> | null = null;
  private retryTimer: NodeJS.Timeout | null = null;
  private disposed = false;

  constructor(private readonly store: Store, private readonly batchSize = 32) {
    this.store.recoverMemoryCaptureJobs();
    if (this.store.hasQueuedMemoryCaptureJobs()) this.kick();
  }

  kick(): void {
    if (this.disposed || this.active || this.retryTimer) return;
    this.active = new Promise<void>(resolve => setImmediate(resolve)).then(() => this.drain()).finally(() => {
      this.active = null;
      if (!this.disposed && !this.retryTimer && this.store.hasQueuedMemoryCaptureJobs()) this.kick();
    });
  }

  async flush(): Promise<void> {
    if (this.retryTimer) { clearTimeout(this.retryTimer); this.retryTimer = null; }
    while (!this.disposed) {
      if (this.active) { await this.active; continue; }
      if (!this.store.hasQueuedMemoryCaptureJobs()) return;
      this.active = this.drain().finally(() => { this.active = null; });
      await this.active;
      if (this.retryTimer) { clearTimeout(this.retryTimer); this.retryTimer = null; }
    }
  }

  private async drain(): Promise<void> {
    for (let count = 0; count < Math.max(1, Math.min(this.batchSize, 100)) && !this.disposed; count++) {
      const job = this.store.claimNextMemoryCaptureJob();
      if (!job) return;
      try {
        const source = this.store.getMemoryCaptureSource(job.projectId, job.messageId);
        if (!source) this.store.completeMemoryCaptureJob(job.id, [], 'source-unavailable');
        else {
          const analysis = analyzeMemoryMessage(source.content);
          this.store.completeMemoryCaptureJob(job.id, analysis.candidates, analysis.reason);
        }
      } catch {
        if (this.store.failMemoryCaptureJob(job.id)) {
          this.retryTimer = setTimeout(() => { this.retryTimer = null; this.kick(); }, Math.min(5000, 250 * 2 ** Math.max(0, job.attempts - 1)));
          this.retryTimer.unref();
        }
        return;
      }
    }
  }

  dispose(): void {
    this.disposed = true;
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.retryTimer = null;
  }
}
