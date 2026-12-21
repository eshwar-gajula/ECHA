import { createHash, randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';

const TTL = 15 * 60_000;
// A lease bounds recovery after a crashed gateway. A short maintenance tick also
// propagates cancellation and privacy removal to the process holding the stream.
const OWNER_LEASE_MS = 90_000, MAINTENANCE_MS = 1_000;
const MAX_RUNS = 32, MAX_FRAMES = 8192, MAX_BYTES = 8 * 1024 * 1024;
export const chatRunIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
type Run = { fingerprint: string; state: 'running' | 'complete' | 'failed' | 'cancelled' | 'expired'; sequence: number; bytes: number; expiresAt: number };
export type ChatRunState = Run['state'];

/** Bounded durable replay of gateway-validated SSE frames. Provider calls are never replayed. */
export class ChatStreamJournal {
  private readonly controllers = new Map<string, AbortController>();
  private readonly ownerId = randomUUID();
  private readonly timer: ReturnType<typeof setInterval>;
  private disposed = false;

  constructor(private readonly db: DatabaseSync, private readonly now = Date.now) {
    db.exec(`CREATE TABLE IF NOT EXISTS chat_stream_runs (
      scope TEXT NOT NULL, id TEXT NOT NULL, fingerprint TEXT NOT NULL, state TEXT NOT NULL,
      sequence INTEGER NOT NULL DEFAULT 0, bytes INTEGER NOT NULL DEFAULT 0, expires_at INTEGER NOT NULL,
      PRIMARY KEY(scope,id));
      CREATE TABLE IF NOT EXISTS chat_stream_frames (
      scope TEXT NOT NULL, id TEXT NOT NULL, sequence INTEGER NOT NULL, frame TEXT NOT NULL,
      PRIMARY KEY(scope,id,sequence), FOREIGN KEY(scope,id) REFERENCES chat_stream_runs(scope,id) ON DELETE CASCADE);
      CREATE TRIGGER IF NOT EXISTS chat_stream_conversation_purge AFTER DELETE ON conversations BEGIN
        DELETE FROM chat_stream_runs WHERE json_extract(CASE WHEN json_valid(scope) THEN scope ELSE '[]' END,'$[0]')=OLD.project_id
          AND json_extract(CASE WHEN json_valid(scope) THEN scope ELSE '[]' END,'$[1]')=OLD.id;
      END;
      CREATE TRIGGER IF NOT EXISTS chat_stream_conversation_readonly AFTER UPDATE OF archived_at,deleted_at ON conversations
      WHEN (OLD.archived_at IS NULL AND NEW.archived_at IS NOT NULL) OR (OLD.deleted_at IS NULL AND NEW.deleted_at IS NOT NULL) BEGIN
        DELETE FROM chat_stream_runs WHERE json_extract(CASE WHEN json_valid(scope) THEN scope ELSE '[]' END,'$[0]')=OLD.project_id
          AND json_extract(CASE WHEN json_valid(scope) THEN scope ELSE '[]' END,'$[1]')=OLD.id;
      END;`);
    this.transaction(() => {
      const columns = db.prepare('PRAGMA table_info(chat_stream_runs)').all() as Array<{ name: string }>;
      if (!columns.some(column => column.name === 'user_message_id')) db.exec('ALTER TABLE chat_stream_runs ADD COLUMN user_message_id TEXT');
      if (!columns.some(column => column.name === 'finalized')) db.exec('ALTER TABLE chat_stream_runs ADD COLUMN finalized INTEGER NOT NULL DEFAULT 0');
      if (!columns.some(column => column.name === 'owner_id')) db.exec('ALTER TABLE chat_stream_runs ADD COLUMN owner_id TEXT');
      if (!columns.some(column => column.name === 'owner_lease_until')) db.exec('ALTER TABLE chat_stream_runs ADD COLUMN owner_lease_until INTEGER');
      db.exec('CREATE INDEX IF NOT EXISTS chat_stream_message_lookup ON chat_stream_runs(scope,user_message_id)');
      // Legacy runs have no owner. Live leases from other gateways remain intact.
      db.prepare(`UPDATE chat_stream_runs SET state='failed',owner_id=NULL,owner_lease_until=NULL
        WHERE state='running' AND (owner_id IS NULL OR owner_lease_until IS NULL OR owner_lease_until<=?)`).run(this.now());
    });
    this.prune();
    this.timer = setInterval(() => {
      try { this.maintainOwners(); this.prune(); }
      catch { /* A busy database must not crash the gateway. Lease expiry remains fail-closed. */ }
    }, MAINTENANCE_MS);
    this.timer.unref();
  }

  private key(scope: string, id: string) { return JSON.stringify([scope, id]); }
  private transaction<T>(action: () => T): T {
    this.db.exec('BEGIN IMMEDIATE');
    try { const result = action(); this.db.exec('COMMIT'); return result; }
    catch (error) { this.db.exec('ROLLBACK'); throw error; }
  }
  private maintainOwners(): void {
    const now = this.now();
    this.transaction(() => {
      for (const [key, controller] of this.controllers) {
        const [scope, id] = JSON.parse(key) as [string, string];
        const renewed = this.db.prepare(`UPDATE chat_stream_runs SET owner_lease_until=? WHERE scope=? AND id=?
          AND state='running' AND owner_id=? AND owner_lease_until>? AND expires_at>?`)
          .run(now + OWNER_LEASE_MS, scope, id, this.ownerId, now, now);
        if (!renewed.changes) { controller.abort(new Error('CHAT_RUN_CANCELLED')); this.controllers.delete(key); }
      }
      this.db.prepare(`UPDATE chat_stream_runs SET state='failed',owner_id=NULL,owner_lease_until=NULL
        WHERE state='running' AND (owner_id IS NULL OR owner_lease_until IS NULL OR owner_lease_until<=?)`).run(now);
    });
  }
  private get(scope: string, id: string): Run | undefined {
    return this.db.prepare(`SELECT fingerprint,state,sequence,bytes,expires_at AS expiresAt FROM chat_stream_runs
      WHERE scope=? AND id=? AND expires_at>?`).get(scope, id, this.now()) as Run | undefined;
  }
  private prune() {
    this.abortRemovedRuns();
    const expired = this.db.prepare('SELECT scope,id FROM chat_stream_runs WHERE expires_at<=?')
      .all(this.now()) as Array<{ scope: string; id: string }>;
    for (const row of expired) {
      this.controllers.get(this.key(row.scope, row.id))?.abort();
      this.controllers.delete(this.key(row.scope, row.id));
      this.db.prepare('DELETE FROM chat_stream_runs WHERE scope=? AND id=? AND expires_at<=?').run(row.scope, row.id, this.now());
    }
  }

  /** Abort local provider streams whose durable rows were removed by a privacy purge.
   * Other gateway processes discover the same removal on their next maintenance tick. */
  abortRemovedRuns(): void {
    for (const [key, controller] of this.controllers) {
      const [scope, id] = JSON.parse(key) as [string, string];
      if (this.db.prepare(`SELECT 1 FROM chat_stream_runs WHERE scope=? AND id=? AND state='running' AND owner_id=?
        AND owner_lease_until>? AND expires_at>?`).get(scope, id, this.ownerId, this.now(), this.now())) continue;
      controller.abort(new Error('CHAT_RUN_REMOVED'));
      this.controllers.delete(key);
    }
  }

  findByMessage(scope: string, userMessageId: string): { id: string; state: ChatRunState } | undefined {
    return this.db.prepare(`SELECT id,state FROM chat_stream_runs WHERE scope=? AND user_message_id=? AND expires_at>?
      ORDER BY rowid DESC LIMIT 1`).get(scope, userMessageId, this.now()) as { id: string; state: ChatRunState } | undefined;
  }

  completedFrames(scope: string, id: string): string[] | undefined {
    const run = this.get(scope, id);
    if (!run || run.state !== 'complete') return undefined;
    const frames = this.db.prepare('SELECT frame FROM chat_stream_frames WHERE scope=? AND id=? ORDER BY sequence')
      .all(scope, id) as Array<{ frame: string }>;
    return frames.length === run.sequence ? frames.map(row => row.frame) : undefined;
  }

  completedReply(scope: string, id: string): { content: string; citations: unknown; provenance: unknown } | undefined {
    const frames = this.completedFrames(scope, id);
    if (!frames) return undefined;
    let content = '', citations: unknown = [], provenance: unknown, done = false, receiptSeen = false;
    try {
      for (const frame of frames) {
        const lines = frame.split('\n');
        const event = lines.find(line => line.startsWith('event:'))?.slice(6).trim() ?? '';
        const data = lines.filter(line => line.startsWith('data:')).map(line => line.slice(5).trimStart()).join('\n');
        if (done) return undefined;
        if (data === '[DONE]') { done = true; continue; }
        const value = JSON.parse(data) as Record<string, unknown>;
        if (event === 'echa.citations') {
          if (receiptSeen || !value || typeof value !== 'object') return undefined;
          receiptSeen = true; citations = value.citations; provenance = value.modelProvenance;
        } else {
          if (event.startsWith('echa.')) return undefined;
          const choices = value?.choices;
          if (Array.isArray(choices) && choices.length) {
            const delta = choices[0]?.delta?.content;
            if (typeof delta === 'string') content += delta;
          }
          if (content.length > 100_000) return undefined;
        }
      }
      return done && content.trim() ? { content, citations, provenance } : undefined;
    } catch { return undefined; }
  }

  belongsToMessage(scope: string, id: string): string | undefined {
    const row = this.db.prepare('SELECT user_message_id AS userMessageId FROM chat_stream_runs WHERE scope=? AND id=? AND expires_at>?')
      .get(scope, id, this.now()) as { userMessageId: string | null } | undefined;
    return row?.userMessageId ?? undefined;
  }

  isFinalized(scope: string, id: string): boolean {
    return Boolean(this.db.prepare('SELECT finalized FROM chat_stream_runs WHERE scope=? AND id=?').get(scope, id)?.finalized);
  }

  markFinalized(scope: string, id: string) {
    this.db.prepare("UPDATE chat_stream_runs SET finalized=1 WHERE scope=? AND id=? AND state='complete'").run(scope, id);
  }

  open(scope: string, id: string, request: unknown, userMessageId?: string): { owner: boolean; signal?: AbortSignal } {
    if (!chatRunIdPattern.test(id)) throw new Error('INVALID_CHAT_RUN');
    if (this.disposed) throw new Error('CHAT_JOURNAL_DISPOSED');
    if (userMessageId && !chatRunIdPattern.test(userMessageId)) throw new Error('INVALID_CHAT_RUN');
    this.prune();
    const fingerprint = createHash('sha256').update(JSON.stringify(request)).digest('hex');
    const acquired = this.transaction(() => {
      const now = this.now();
      this.db.prepare(`UPDATE chat_stream_runs SET state='failed',owner_id=NULL,owner_lease_until=NULL
        WHERE scope=? AND state='running' AND (owner_id IS NULL OR owner_lease_until IS NULL OR owner_lease_until<=?)`).run(scope, now);
      const existing = this.get(scope, id);
      if (existing) {
        if (existing.fingerprint !== fingerprint) throw new Error('CHAT_RUN_CONFLICT');
        return { owner: false };
      }
      if (userMessageId) {
        const previous = this.findByMessage(scope, userMessageId);
        if (previous && (previous.state === 'running' || previous.state === 'complete')) throw new Error('CHAT_RUN_CONFLICT');
      }
      // Retain compact tombstones for the full idempotency window when replay buffers
      // are evicted. A repeated POST must never start another provider invocation.
      const total = Number(this.db.prepare('SELECT count(*) AS n FROM chat_stream_runs').get()?.n);
      if (total >= 4096) throw new Error('CHAT_RUN_CAPACITY');
      const buffered = Number(this.db.prepare("SELECT count(*) AS n FROM chat_stream_runs WHERE state!='expired'").get()?.n);
      if (buffered >= MAX_RUNS) {
        const oldest = this.db.prepare("SELECT scope,id FROM chat_stream_runs WHERE state IN ('complete','failed','cancelled') ORDER BY expires_at,scope,id LIMIT 1")
          .get() as { scope: string; id: string } | undefined;
        if (!oldest) throw new Error('CHAT_RUN_CAPACITY');
        this.db.prepare('DELETE FROM chat_stream_frames WHERE scope=? AND id=?').run(oldest.scope, oldest.id);
        this.db.prepare("UPDATE chat_stream_runs SET state='expired',sequence=0,bytes=0 WHERE scope=? AND id=?").run(oldest.scope, oldest.id);
      }
      this.db.prepare(`INSERT INTO chat_stream_runs(scope,id,fingerprint,state,expires_at,user_message_id,owner_id,owner_lease_until)
        VALUES(?,?,?,'running',?,?,?,?)`).run(scope, id, fingerprint, now + TTL, userMessageId ?? null, this.ownerId, now + OWNER_LEASE_MS);
      return { owner: true };
    });
    if (!acquired.owner) return acquired;
    const controller = new AbortController();
    this.controllers.set(this.key(scope, id), controller);
    return { owner: true, signal: controller.signal };
  }

  finish(scope: string, id: string, state: Run['state']) {
    if (this.disposed) return;
    this.db.prepare(`UPDATE chat_stream_runs SET state=?,owner_id=NULL,owner_lease_until=NULL
      WHERE scope=? AND id=? AND state='running' AND owner_id=? AND owner_lease_until>? AND expires_at>?`)
      .run(state, scope, id, this.ownerId, this.now(), this.now());
    this.controllers.delete(this.key(scope, id));
  }

  cancel(scope: string, id: string): boolean {
    const found = this.transaction(() => {
      if (!this.get(scope, id)) return false;
      if (this.isFinalized(scope, id)) return true;
      this.db.prepare(`UPDATE chat_stream_runs SET state='cancelled',owner_id=NULL,owner_lease_until=NULL
        WHERE scope=? AND id=? AND state IN ('running','complete')`).run(scope, id);
      return true;
    });
    if (!found) return false;
    this.controllers.get(this.key(scope, id))?.abort(new Error('CHAT_RUN_CANCELLED'));
    this.controllers.delete(this.key(scope, id));
    return true;
  }

  async record(scope: string, id: string, response: Promise<Response>): Promise<void> {
    const key = this.key(scope, id);
    const owner = this.controllers.get(key);
    const ownsRun = () => !this.disposed && !!owner && this.controllers.get(key) === owner && !owner.signal.aborted;
    const finish = (state: Run['state']) => { if (ownsRun()) this.finish(scope, id, state); };
    let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
    let abort: (() => void) | undefined;
    try {
      // A provider may ignore cancellation while opening or reading a stream.
      // Release the recorder promptly and discard any response that arrives late.
      if (!owner || !ownsRun()) {
        void response.then(result => result.body?.cancel(), () => {}).catch(() => {});
        return;
      }
      const cancelled = new Promise<never>((_, reject) => {
        abort = () => {
          if (reader) void reader.cancel().catch(() => {});
          reject(new Error('CHAT_RUN_CANCELLED'));
        };
        owner.signal.addEventListener('abort', abort, { once: true });
      });
      const opening = response.then(result => {
        if (!ownsRun()) {
          void result.body?.cancel().catch(() => {});
          throw new Error('CHAT_RUN_CANCELLED');
        }
        return result;
      });
      const result = await Promise.race([opening, cancelled]);
      if (this.disposed) { if (result.body) void result.body.cancel().catch(() => {}); return; }
      if (!ownsRun()) { if (result.body) void result.body.cancel().catch(() => {}); return; }
      if (!result.ok || !result.body) {
        void result.body?.cancel().catch(() => {});
        finish('failed'); return;
      }
      reader = result.body.getReader();
      const decoder = new TextDecoder('utf-8', { fatal: true });
      let pending = '', sequence = 0, bytes = 0, doneMarker = false;
      const insert = this.db.prepare('INSERT INTO chat_stream_frames(scope,id,sequence,frame) VALUES(?,?,?,?)');
      const update = this.db.prepare(`UPDATE chat_stream_runs SET sequence=?,bytes=? WHERE scope=? AND id=? AND state='running'
        AND owner_id=? AND owner_lease_until>? AND expires_at>?`);
      const save = (raw: string) => {
        const frame = raw.split(/\r\n|\n|\r/u).filter(line => !line.startsWith('id:')).join('\n');
        if (!frame || !frame.split('\n').some(line => line.startsWith('data:'))) return;
        if (/^data:\s*\[DONE\]\s*$/mu.test(frame)) doneMarker = true;
        bytes += Buffer.byteLength(frame, 'utf8');
        if (++sequence > MAX_FRAMES || bytes > MAX_BYTES) throw new Error('CHAT_RUN_LIMIT');
        if (!ownsRun()) throw new Error('CHAT_RUN_CANCELLED');
        // The ownership check and frame insertion share a write transaction.
        // A remote cancellation or purge cannot interleave with this write.
        this.transaction(() => {
          const now = this.now();
          if (!update.run(sequence, bytes, scope, id, this.ownerId, now, now).changes) throw new Error('CHAT_RUN_CANCELLED');
          insert.run(scope, id, sequence, frame);
        });
      };
      for (;;) {
        // Cancelling a Web Streams reader resolves its pending read immediately,
        // even when the underlying source's cancel promise never settles.
        const part = await reader.read();
        if (!ownsRun()) throw new Error('CHAT_RUN_CANCELLED');
        pending += decoder.decode(part.value, { stream: !part.done });
        if (Buffer.byteLength(pending, 'utf8') > MAX_BYTES) throw new Error('CHAT_RUN_LIMIT');
        let separator: RegExpExecArray | null;
        while ((separator = /\r\n\r\n|\n\n|\r\r/u.exec(pending))) {
          save(pending.slice(0, separator.index));
          pending = pending.slice(separator.index + separator[0].length);
        }
        if (part.done) break;
      }
      if (pending.trim() || !doneMarker) throw new Error('CHAT_RUN_INCOMPLETE');
      finish('complete');
    } catch {
      finish('failed');
      owner?.abort();
      if (reader) void reader.cancel().catch(() => {});
    } finally {
      if (abort) owner?.signal.removeEventListener('abort', abort);
      reader?.releaseLock();
    }
  }

  subscribe(scope: string, id: string, after: number, signal?: AbortSignal): ReadableStream<Uint8Array> | undefined {
    const run = this.get(scope, id);
    if (!run || !Number.isSafeInteger(after) || after < 0 || after > run.sequence) return undefined;
    let cursor = after, closed = false;
    const encoder = new TextEncoder();
    return new ReadableStream({
      pull: async controller => {
        while (!closed) {
          if (signal?.aborted) { closed = true; controller.close(); return; }
          const current = this.get(scope, id);
          if (!current) { closed = true; controller.close(); return; }
          const next = this.db.prepare('SELECT frame FROM chat_stream_frames WHERE scope=? AND id=? AND sequence=?')
            .get(scope, id, cursor + 1) as { frame: string } | undefined;
          // A subscriber must never see DONE before the journal is durable and
          // finalizable. Otherwise a fast client can race the recorder's EOF.
          if (next && !(current.state === 'running' && /^data:\s*\[DONE\]\s*$/mu.test(next.frame))) {
            cursor++; controller.enqueue(encoder.encode(`id: ${cursor}\n${next.frame}\n\n`)); return;
          }
          if (current.state !== 'running') {
            closed = true;
            if (current.state !== 'complete') controller.enqueue(encoder.encode(`event: echa.stream-error\ndata: ${JSON.stringify({ state: current.state })}\n\n`));
            controller.close(); return;
          }
          await new Promise(resolve => setTimeout(resolve, 40));
        }
      },
      cancel() { closed = true; }
    });
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    clearInterval(this.timer);
    for (const controller of this.controllers.values()) controller.abort();
    this.controllers.clear();
    this.db.prepare(`UPDATE chat_stream_runs SET state='failed',owner_id=NULL,owner_lease_until=NULL
      WHERE state='running' AND owner_id=?`).run(this.ownerId);
  }
}
