import { createHash } from 'node:crypto';
import type { MemoryItem, Store } from './storage.js';
import { OllamaEmbeddings, type OllamaEmbeddingIdentity } from './ollama-embeddings.js';

const MAX_MEMORIES = 256;
const MAX_FLOATS = 2_000_000;
const BATCH = 16;
const BUILD_TIMEOUT_MS = 300_000;
const SEARCH_TIMEOUT_MS = 60_000;
// Cosine similarity is model-dependent. This conservative floor rejects weak
// matches before memories can enter a conversation's model context.
const MIN_MEMORY_COSINE = 0.2;
type Embeddings = Pick<OllamaEmbeddings, 'resolveIdentity' | 'embed'>;
type VectorRow = { memoryId: string; revision: number; sha256: string; model: string; digest: string; dimensions: number; vector: Uint8Array };
export type SemanticMemoryStatus = { state: 'missing' | 'ready' | 'stale'; configured: boolean; memories: number; model?: string; dimensions?: number };

const hash = (text: string) => createHash('sha256').update(text, 'utf8').digest('hex');
const sameIdentity = (a: OllamaEmbeddingIdentity, b: OllamaEmbeddingIdentity) => a.model === b.model && a.digest === b.digest;
function deadline(signal: AbortSignal | undefined, ms: number): AbortSignal {
  return signal ? AbortSignal.any([signal, AbortSignal.timeout(ms)]) : AbortSignal.timeout(ms);
}

/** Explicit, local-only embeddings of active project memories. Vectors never confer access to a memory. */
export class SemanticMemoryIndex {
  private building = false;
  constructor(private readonly store: Store, private readonly client?: Embeddings) {}

  private active(projectId: string): MemoryItem[] {
    if (!this.store.getProject(projectId)) throw new Error('PROJECT_NOT_FOUND');
    const now = new Date().toISOString();
    const ids = this.store.db.prepare(`SELECT id FROM memories WHERE project_id=? AND superseded_by IS NULL
      AND (expires_at IS NULL OR expires_at>?) AND NOT EXISTS(
        SELECT 1 FROM messages m JOIN conversations c ON c.id=m.conversation_id WHERE m.id=memories.source_message_id
        AND (c.is_temporary=1 OR c.deleted_at IS NOT NULL OR (c.expires_at IS NOT NULL AND c.expires_at<=?)))
      ORDER BY id LIMIT ?`).all(projectId, now, now, MAX_MEMORIES + 1) as Array<{ id: string }>;
    if (ids.length > MAX_MEMORIES) throw new Error('SEMANTIC_MEMORY_LIMIT');
    return ids.flatMap(({ id }) => { const item = this.store.getMemory(projectId, id); return item ? [item] : []; });
  }

  private vectors(projectId: string): VectorRow[] {
    return this.store.db.prepare(`SELECT memory_id AS memoryId,revision,content_sha256 AS sha256,model,digest,dimensions,vector
      FROM memory_semantic_vectors WHERE project_id=? ORDER BY memory_id LIMIT ?`).all(projectId, MAX_MEMORIES + 1) as VectorRow[];
  }

  async status(projectId: string, signal?: AbortSignal): Promise<SemanticMemoryStatus> {
    signal?.throwIfAborted();
    const inspect = () => {
      const active = this.active(projectId), rows = this.vectors(projectId);
      if (!rows.length) return { status: { state: 'missing', configured: !!this.client, memories: active.length } as SemanticMemoryStatus };
      const first = rows[0]!;
      const details = { configured: !!this.client, memories: active.length, model: first.model, dimensions: first.dimensions };
      const byId = new Map(active.map(item => [item.id, item]));
      const valid = !!this.client && rows.length === active.length && Number.isSafeInteger(first.dimensions) &&
        first.dimensions >= 1 && first.dimensions <= 8192 && rows.length * first.dimensions <= MAX_FLOATS && !rows.some(row => {
          const item = byId.get(row.memoryId);
          if (!item || item.revision !== row.revision || hash(item.content) !== row.sha256 ||
              !sameIdentity(row, first) || row.dimensions !== first.dimensions || row.vector.byteLength !== row.dimensions * 4) return true;
          const bytes = Buffer.from(row.vector);
          let nonzero = false;
          for (let i = 0; i < row.dimensions; i++) {
            const value = bytes.readFloatLE(i * 4);
            if (!Number.isFinite(value) || Math.abs(value) > 1e6) return true;
            if (value !== 0) nonzero = true;
          }
          return !nonzero;
        });
      return { status: { ...details, state: valid ? 'ready' : 'stale' } as SemanticMemoryStatus, identity: first };
    };
    const initial = inspect();
    if (!this.client || initial.status.state !== 'ready') return initial.status;
    const identity = await this.client.resolveIdentity(deadline(signal, SEARCH_TIMEOUT_MS));
    signal?.throwIfAborted();
    // Discovery may yield while another process edits, deletes or rebuilds the
    // index. Report readiness only for the current, validated snapshot.
    const current = inspect();
    if (current.status.state !== 'ready' || !current.identity) return current.status;
    return { ...current.status, state: sameIdentity(identity, current.identity) ? 'ready' : 'stale' };
  }

  async build(projectId: string, signal?: AbortSignal): Promise<SemanticMemoryStatus> {
    if (!this.client) throw new Error('SEMANTIC_MEMORY_NOT_CONFIGURED');
    if (this.building) throw new Error('SEMANTIC_MEMORY_BUILD_IN_PROGRESS');
    const operation = deadline(signal, BUILD_TIMEOUT_MS);
    operation.throwIfAborted();
    const active = this.active(projectId);
    if (!active.length) throw new Error('SEMANTIC_MEMORY_EMPTY');
    this.building = true;
    try {
      const identity = await this.client.resolveIdentity(operation);
      // Memory revisions and content hashes fence reuse after corrections.
      // A model retag invalidates every cached vector for this project.
      const old = this.vectors(projectId);
      const byId = new Map(old.map(row => [row.memoryId, row]));
      const vectors: Array<Buffer | undefined> = new Array(active.length);
      let dimensions = 0;
      for (const [index, item] of active.entries()) {
        const row = byId.get(item.id);
        if (!row || row.revision !== item.revision || row.sha256 !== hash(item.content) || !sameIdentity(row, identity) ||
            !Number.isSafeInteger(row.dimensions) || row.dimensions < 1 || row.dimensions > 8192 ||
            row.vector.byteLength !== row.dimensions * 4 || (dimensions && dimensions !== row.dimensions) ||
            row.dimensions * active.length > MAX_FLOATS) continue;
        const bytes = Buffer.from(row.vector);
        let nonzero = false, valid = true;
        for (let i = 0; i < row.dimensions; i++) {
          const value = bytes.readFloatLE(i * 4);
          if (!Number.isFinite(value) || Math.abs(value) > 1e6) { valid = false; break; }
          if (value !== 0) nonzero = true;
        }
        if (valid && nonzero) { dimensions = row.dimensions; vectors[index] = bytes; }
      }
      const missing = active.map((item, index) => ({ item, index })).filter(entry => !vectors[entry.index]);
      for (let offset = 0; offset < missing.length;) {
        operation.throwIfAborted();
        const texts: string[] = [];
        let bytes = 0;
        while (offset + texts.length < missing.length && texts.length < BATCH) {
          const text = missing[offset + texts.length]!.item.content, size = Buffer.byteLength(text, 'utf8');
          if (size > 64 * 1024) throw new Error('SEMANTIC_MEMORY_LIMIT');
          if (bytes + size > 64 * 1024) break;
          texts.push(text); bytes += size;
        }
        // Identity resolution and earlier batches can await long enough for a
        // memory to be corrected, deleted, expired, or made private. Do not
        // dispatch a stale snapshot to even a local embedding provider.
        const assertBatchCurrent = () => {
          for (const entry of missing.slice(offset, offset + texts.length)) {
            const current = this.store.getMemory(projectId, entry.item.id);
            if (!current || current.revision !== entry.item.revision || hash(current.content) !== hash(entry.item.content)) {
              throw new Error('SEMANTIC_MEMORY_CONFLICT');
            }
          }
        };
        assertBatchCurrent();
        operation.throwIfAborted();
        const batch = await this.client.embed(texts, operation, assertBatchCurrent);
        if (!sameIdentity(identity, batch.identity)) throw new Error('OLLAMA_MODEL_CHANGED');
        if (!Number.isSafeInteger(batch.dimensions) || batch.dimensions < 1 || batch.dimensions > 8192 ||
          (dimensions && dimensions !== batch.dimensions) || batch.dimensions * active.length > MAX_FLOATS ||
          batch.vectors.length !== texts.length) throw new Error('INVALID_SEMANTIC_MEMORY_VECTOR');
        dimensions = batch.dimensions;
        for (const [index, vector] of batch.vectors.entries()) {
          if (vector.length !== dimensions || !vector.every(n => Number.isFinite(n) && Math.abs(n) <= 1e6) || !vector.some(n => n !== 0))
            throw new Error('INVALID_SEMANTIC_MEMORY_VECTOR');
          const bytes = Buffer.allocUnsafe(dimensions * 4);
          vector.forEach((value, index) => bytes.writeFloatLE(value, index * 4));
          vectors[missing[offset + index]!.index] = bytes;
        }
        offset += texts.length;
      }
      if (!sameIdentity(identity, await this.client.resolveIdentity(operation))) throw new Error('OLLAMA_MODEL_CHANGED');
      operation.throwIfAborted();
      const db = this.store.db;
      db.exec('BEGIN IMMEDIATE');
      try {
        const current = this.active(projectId);
        if (current.length !== active.length || current.some((item, index) => item.id !== active[index]!.id ||
          item.revision !== active[index]!.revision || hash(item.content) !== hash(active[index]!.content))) throw new Error('SEMANTIC_MEMORY_CONFLICT');
        db.prepare('DELETE FROM memory_semantic_vectors WHERE project_id=?').run(projectId);
        const insert = db.prepare(`INSERT INTO memory_semantic_vectors(project_id,memory_id,revision,content_sha256,model,digest,dimensions,vector,indexed_at)
          VALUES(?,?,?,?,?,?,?,?,?)`);
        const now = new Date().toISOString();
        active.forEach((item, index) => {
          const vector = vectors[index];
          if (!vector) throw new Error('INVALID_SEMANTIC_MEMORY_VECTOR');
          insert.run(projectId, item.id, item.revision, hash(item.content), identity.model, identity.digest, dimensions, vector, now);
        });
        db.exec('COMMIT');
      } catch (error) { db.exec('ROLLBACK'); throw error; }
      return { state: 'ready', configured: true, memories: active.length, model: identity.model, dimensions };
    } finally { this.building = false; }
  }

  async search(projectId: string, query: string, limit = 8, signal?: AbortSignal): Promise<MemoryItem[]> {
    if (!this.client) throw new Error('SEMANTIC_MEMORY_NOT_CONFIGURED');
    if (typeof query !== 'string' || !query.trim() || query.length > 4000 || query.includes('\0') ||
      !Number.isSafeInteger(limit) || limit < 1 || limit > 12) throw new Error('INVALID_SEMANTIC_MEMORY_QUERY');
    const operation = deadline(signal, SEARCH_TIMEOUT_MS);
    operation.throwIfAborted();
    const active = this.active(projectId), rows = this.vectors(projectId);
    if (!rows.length || rows.length !== active.length || rows.length > MAX_MEMORIES) throw new Error('SEMANTIC_MEMORY_STALE');
    const batch = await this.client.embed([query], operation);
    operation.throwIfAborted();
    if (!Number.isSafeInteger(batch.dimensions) || batch.dimensions < 1 || batch.dimensions > 8192 || batch.vectors.length !== 1 ||
      rows.length * batch.dimensions > MAX_FLOATS) throw new Error('INVALID_SEMANTIC_MEMORY_VECTOR');
    const queryVector = batch.vectors[0]!;
    if (queryVector.length !== batch.dimensions || !queryVector.every(n => Number.isFinite(n) && Math.abs(n) <= 1e6)) throw new Error('INVALID_SEMANTIC_MEMORY_VECTOR');
    const queryNorm = Math.hypot(...queryVector);
    if (!queryNorm) throw new Error('INVALID_SEMANTIC_MEMORY_VECTOR');
    // Re-read after inference so edits, deletion, expiry and conversation privacy changes cannot leak stale content.
    const current = this.active(projectId), currentRows = this.vectors(projectId);
    if (current.length !== rows.length || currentRows.length !== rows.length) throw new Error('SEMANTIC_MEMORY_STALE');
    const byId = new Map(current.map(item => [item.id, item]));
    const ranked = currentRows.map(row => {
      const item = byId.get(row.memoryId);
      if (!item || item.revision !== row.revision || hash(item.content) !== row.sha256 || !sameIdentity(row, batch.identity) ||
        row.dimensions !== batch.dimensions || row.vector.byteLength !== row.dimensions * 4) throw new Error('SEMANTIC_MEMORY_STALE');
      const bytes = Buffer.from(row.vector); let dot = 0, norm = 0;
      for (let i = 0; i < row.dimensions; i++) {
        const value = bytes.readFloatLE(i * 4);
        if (!Number.isFinite(value)) throw new Error('INVALID_SEMANTIC_MEMORY_VECTOR');
        dot += value * queryVector[i]!; norm += value * value;
      }
      if (!norm) throw new Error('INVALID_SEMANTIC_MEMORY_VECTOR');
      return { item, score: dot / (Math.sqrt(norm) * queryNorm) };
    });
    return ranked.filter(entry => Number.isFinite(entry.score) && entry.score >= MIN_MEMORY_COSINE)
      .sort((a, b) => b.score - a.score || a.item.id.localeCompare(b.item.id)).slice(0, limit).map(entry => entry.item);
  }
}

export function semanticMemoryFromEnvironment(store: Store, env: NodeJS.ProcessEnv): SemanticMemoryIndex {
  const endpoint = env.ECHA_OLLAMA_EMBEDDING_URL, model = env.ECHA_OLLAMA_EMBEDDING_MODEL;
  if (!endpoint || !model) return new SemanticMemoryIndex(store);
  try { return new SemanticMemoryIndex(store, new OllamaEmbeddings({ endpoint, model })); }
  catch { return new SemanticMemoryIndex(store); }
}
