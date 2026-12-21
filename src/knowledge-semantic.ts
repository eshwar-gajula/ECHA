import type { Store, KnowledgeSearchResult } from './storage.js';
import { OllamaEmbeddings, type OllamaEmbeddingIdentity } from './ollama-embeddings.js';

const MAX_CHUNKS = 2048;
const MAX_FLOATS = 4_000_000;
const WARMUP_TIMEOUT_MS = 30_000;
const CHUNK_BYTES = 2000;
// Cosine scores are model-dependent. This conservative floor mirrors semantic
// memory retrieval and prevents nearly orthogonal chunks from gaining a fusion vote.
const MIN_KNOWLEDGE_COSINE = 0.2;
type Chunk = { documentId: number; sha256: string; ordinal: number; startLine: number; endLine: number; text: string };
export type SemanticIndexStatus = { state: 'ready' | 'missing' | 'stale'; configured: boolean; configurationError?: boolean;
  model?: string; dimensions?: number; chunks?: number; indexedAt?: string };
type IndexRow = { generation: string; model: string; digest: string; dimensions: number; indexedAt: string; chunks: number };
type EmbeddingClient = Pick<OllamaEmbeddings, 'resolveIdentity' | 'embed'>;

/** Split on line boundaries where possible, retaining source locations for verified previews. */
function documentChunks(documentId: number, sha256: string, content: string): Chunk[] {
  const chunks: Chunk[] = [];
  let text = '', start = 1, end = 1;
  const flush = () => {
    if (text.trim()) chunks.push({ documentId, sha256, ordinal: chunks.length, startLine: start, endLine: end, text });
    text = '';
  };
  const lines = content.split(/\r\n|[\r\n]/u);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    // Citations address complete lines. Skip oversized lines instead of
    // embedding fragments that cannot be independently located in a citation.
    if (Buffer.byteLength(line, 'utf8') > CHUNK_BYTES) { flush(); continue; }
    const segment = line;
    if (text && (Buffer.byteLength(text + '\n' + segment, 'utf8') > CHUNK_BYTES || i + 1 - start >= 40)) flush();
    if (!text) { start = i + 1; text = segment; } else text += '\n' + segment;
    end = i + 1;
  }
  flush();
  return chunks;
}

function sameIdentity(a: OllamaEmbeddingIdentity, b: OllamaEmbeddingIdentity): boolean {
  return a.model === b.model && a.digest === b.digest;
}

function vectorBytes(vector: number[]): Buffer {
  const bytes = Buffer.allocUnsafe(vector.length * 4);
  vector.forEach((value, index) => bytes.writeFloatLE(value, index * 4));
  return bytes;
}

/** Explicitly built local index. Every result still requires live source-hash verification. */
export class KnowledgeSemanticIndex {
  private readonly building = new Set<string>();
  constructor(private readonly store: Store, private readonly client?: EmbeddingClient, private readonly configurationError = false) {}

  private row(projectId: string): IndexRow | undefined {
    return this.store.db.prepare(`SELECT s.generation_id AS generation,s.model,s.digest,s.dimensions,s.indexed_at AS indexedAt,
      (SELECT count(*) FROM knowledge_semantic_chunks c WHERE c.project_id=s.project_id) AS chunks
      FROM knowledge_semantic_indexes s WHERE s.project_id=?`).get(projectId) as IndexRow | undefined;
  }

  async status(projectId: string, signal?: AbortSignal): Promise<SemanticIndexStatus> {
    signal?.throwIfAborted();
    const inspect = () => {
      const generation = this.store.getKnowledgeSyncGeneration(projectId);
      if (generation === undefined) throw new Error('PROJECT_NOT_FOUND');
      const row = this.row(projectId);
      const configuration = { configured: !!this.client, ...(this.configurationError ? { configurationError: true } : {}) };
      if (!row) return { status: { state: 'missing', ...configuration } as SemanticIndexStatus };
      const details = { ...configuration, model: row.model, dimensions: row.dimensions, chunks: row.chunks, indexedAt: row.indexedAt };
      let valid = !!this.client && generation === row.generation && Number.isSafeInteger(row.dimensions) &&
        row.dimensions >= 1 && row.dimensions <= 8192 && row.chunks >= 1 && row.chunks <= MAX_CHUNKS && row.chunks * row.dimensions <= MAX_FLOATS;
      if (valid) {
        // Avoid loading oversized corrupt blobs. Every chunk must still refer to
        // the current project document version and contain a usable vector.
        const chunks = this.store.db.prepare(`SELECT c.sha256,d.sha256 AS documentHash,c.start_line AS startLine,c.end_line AS endLine,
          CASE WHEN length(c.vector)=? THEN c.vector ELSE NULL END AS vector
          FROM knowledge_semantic_chunks c LEFT JOIN knowledge_documents d ON d.id=c.document_id AND d.project_id=c.project_id
          WHERE c.project_id=? LIMIT ?`).all(row.dimensions * 4, projectId, MAX_CHUNKS + 1) as Array<{
            sha256: string; documentHash: string | null; startLine: number; endLine: number; vector: Uint8Array | null }>;
        valid = chunks.length === row.chunks && chunks.every(chunk => {
          if (!chunk.documentHash || chunk.sha256 !== chunk.documentHash || !Number.isSafeInteger(chunk.startLine) || chunk.startLine < 1 ||
              !Number.isSafeInteger(chunk.endLine) || chunk.endLine < chunk.startLine || chunk.endLine - chunk.startLine >= 40 ||
              !chunk.vector || chunk.vector.byteLength !== row.dimensions * 4) return false;
          const bytes = Buffer.from(chunk.vector);
          let nonzero = false;
          for (let i = 0; i < row.dimensions; i++) {
            const value = bytes.readFloatLE(i * 4);
            if (!Number.isFinite(value) || Math.abs(value) > 1e6) return false;
            if (value !== 0) nonzero = true;
          }
          return nonzero;
        });
      }
      return { status: { state: valid ? 'ready' : 'stale', ...details } as SemanticIndexStatus, row };
    };
    const initial = inspect();
    if (!this.client || initial.status.state !== 'ready') return initial.status;
    const identity = await this.client.resolveIdentity(signal);
    signal?.throwIfAborted();
    // The index or its source generation may change while discovery awaits.
    const current = inspect();
    if (current.status.state !== 'ready' || !current.row) return current.status;
    return { ...current.status, state: sameIdentity(identity, current.row) ? 'ready' : 'stale' };
  }

  async build(projectId: string, signal?: AbortSignal): Promise<SemanticIndexStatus> {
    if (!this.client) throw new Error('SEMANTIC_NOT_CONFIGURED');
    if (this.building.has(projectId)) throw new Error('SEMANTIC_BUILD_IN_PROGRESS');
    if (this.building.size >= 1) throw new Error('SEMANTIC_BUILD_IN_PROGRESS');
    const generation = this.store.getKnowledgeSyncGeneration(projectId);
    if (generation === undefined) throw new Error('PROJECT_NOT_FOUND');
    if (!generation) throw new Error('KNOWLEDGE_NOT_INDEXED');
    this.building.add(projectId);
    try {
      signal?.throwIfAborted();
      const documents = this.store.db.prepare(`SELECT id,sha256,content FROM knowledge_documents WHERE project_id=? ORDER BY id`)
        .all(projectId) as Array<{ id: number; sha256: string; content: string }>;
      const chunks: Chunk[] = [];
      for (const document of documents) {
        chunks.push(...documentChunks(document.id, document.sha256, document.content));
        if (chunks.length > MAX_CHUNKS) throw new Error('SEMANTIC_INDEX_LIMIT');
      }
      if (!chunks.length) throw new Error('KNOWLEDGE_NOT_INDEXED');
      const identity = await this.client.resolveIdentity(signal);
      // Explicit builds may load a cold local model. No project content is used for warm-up.
      const warmupDeadline = AbortSignal.timeout(WARMUP_TIMEOUT_MS);
      const warmupSignal = signal ? AbortSignal.any([signal, warmupDeadline]) : warmupDeadline;
      const warmup = await this.client.embed(['Local semantic index readiness check.'], warmupSignal);
      warmupSignal.throwIfAborted();
      if (!sameIdentity(identity, warmup.identity)) throw new Error('OLLAMA_MODEL_CHANGED');
      const dimensions = warmup.dimensions;
      const probe = warmup.vectors[0];
      if (!Number.isSafeInteger(dimensions) || dimensions < 1 || dimensions > 8192 || warmup.vectors.length !== 1 ||
          !probe || probe.length !== dimensions || !probe.every(n => Number.isFinite(n) && Math.abs(n) <= 1e6) || !probe.some(n => n !== 0) ||
          dimensions * chunks.length > MAX_FLOATS) throw new Error('INVALID_OLLAMA_RESPONSE');
      // A synchronized document can retain its ID while its content changes.
      // Reuse only vectors bound to the same content hash, chunk location and
      // exact model identity. A new generation still fences publication below.
      const reusable = new Map<string, Buffer>();
      const chunkKey = (chunk: Pick<Chunk, 'documentId' | 'sha256' | 'ordinal' | 'startLine' | 'endLine'>) =>
        JSON.stringify([chunk.documentId, chunk.sha256, chunk.ordinal, chunk.startLine, chunk.endLine]);
      // A separate process can rebuild the index while this process reads it.
      // Read model metadata and vectors from the same SQLite snapshot.
      const cacheDb = this.store.db;
      cacheDb.exec('BEGIN');
      let stored: Array<Omit<Chunk, 'text'> & { vector: Uint8Array }> = [];
      try {
        const previous = this.row(projectId);
        if (previous && sameIdentity(identity, previous) && previous.dimensions === dimensions) {
          const limit = Math.min(MAX_CHUNKS, Math.floor(MAX_FLOATS / dimensions));
          stored = cacheDb.prepare(`SELECT document_id AS documentId,sha256,ordinal,start_line AS startLine,
            end_line AS endLine,vector FROM knowledge_semantic_chunks WHERE project_id=? AND length(vector)=? LIMIT ?`)
            .all(projectId, dimensions * 4, limit + 1) as typeof stored;
          if (stored.length > limit) stored = [];
        }
        cacheDb.exec('COMMIT');
      } catch (error) { cacheDb.exec('ROLLBACK'); throw error; }
      for (const item of stored) {
          if (item.vector.byteLength !== dimensions * 4) continue;
          const bytes = Buffer.from(item.vector);
          let valid = false, malformed = false;
          for (let i = 0; i < dimensions; i++) {
            const value = bytes.readFloatLE(i * 4);
            if (!Number.isFinite(value) || Math.abs(value) > 1e6) { malformed = true; break; }
            if (value !== 0) valid = true;
          }
          if (valid && !malformed) reusable.set(chunkKey(item), bytes);
      }
      const vectors: Array<Buffer | undefined> = chunks.map(chunk => reusable.get(chunkKey(chunk)));
      const missing = chunks.map((chunk, index) => ({ chunk, index })).filter(item => !vectors[item.index]);
      for (let offset = 0; offset < missing.length; offset += 16) {
        signal?.throwIfAborted();
        const selected = missing.slice(offset, offset + 16);
        const batch = await this.client.embed(selected.map(item => item.chunk.text), signal);
        if (!sameIdentity(identity, batch.identity) || dimensions !== batch.dimensions) throw new Error('OLLAMA_MODEL_CHANGED');
        if (batch.vectors.length !== selected.length) throw new Error('SEMANTIC_INDEX_LIMIT');
        for (const [index, vector] of batch.vectors.entries()) {
          if (vector.length !== dimensions || !vector.every(n => Number.isFinite(n) && Math.abs(n) <= 1e6) || !vector.some(n => n !== 0)) throw new Error('INVALID_OLLAMA_RESPONSE');
          vectors[selected[index]!.index] = vectorBytes(vector);
        }
      }
      signal?.throwIfAborted();
      if (!sameIdentity(identity, await this.client.resolveIdentity(signal))) throw new Error('OLLAMA_MODEL_CHANGED');
      signal?.throwIfAborted();
      const indexedAt = new Date().toISOString();
      const db = this.store.db;
      db.exec('BEGIN IMMEDIATE');
      try {
        if (this.store.getKnowledgeSyncGeneration(projectId) !== generation) throw new Error('SEMANTIC_INDEX_CONFLICT');
        db.prepare('DELETE FROM knowledge_semantic_indexes WHERE project_id=?').run(projectId);
        db.prepare('INSERT INTO knowledge_semantic_indexes(project_id,generation_id,model,digest,dimensions,indexed_at) VALUES(?,?,?,?,?,?)')
          .run(projectId, generation, identity.model, identity.digest, dimensions, indexedAt);
        const insert = db.prepare('INSERT INTO knowledge_semantic_chunks(project_id,document_id,sha256,ordinal,start_line,end_line,vector) VALUES(?,?,?,?,?,?,?)');
        chunks.forEach((chunk, index) => {
          const vector = vectors[index];
          if (!vector) throw new Error('INVALID_OLLAMA_RESPONSE');
          insert.run(projectId, chunk.documentId, chunk.sha256, chunk.ordinal, chunk.startLine, chunk.endLine, vector);
        });
        db.exec('COMMIT');
      } catch (error) { db.exec('ROLLBACK'); throw error; }
      return { state: 'ready', configured: true, model: identity.model, dimensions, chunks: chunks.length, indexedAt };
    } finally { this.building.delete(projectId); }
  }

  async search(projectId: string, query: string, signal?: AbortSignal): Promise<KnowledgeSearchResult[]> {
    if (!this.client) throw new Error('SEMANTIC_NOT_CONFIGURED');
    if (!query.trim() || query.length > 200 || query.includes('\0')) throw new Error('INVALID_KNOWLEDGE_QUERY');
    const generation = this.store.getKnowledgeSyncGeneration(projectId);
    if (generation === undefined) throw new Error('PROJECT_NOT_FOUND');
    const row = this.row(projectId);
    if (!row || row.generation !== generation) throw new Error('SEMANTIC_INDEX_STALE');
    const batch = await this.client.embed([query], signal);
    if (!sameIdentity(row, batch.identity) || row.dimensions !== batch.dimensions) throw new Error('SEMANTIC_INDEX_STALE');
    const queryVector = batch.vectors[0];
    if (!queryVector || queryVector.length !== row.dimensions || !queryVector.every(Number.isFinite)) throw new Error('INVALID_OLLAMA_RESPONSE');
    signal?.throwIfAborted();
    // The index can be rebuilt while embedding is in flight without changing
    // the document generation. Read its identity and vectors in one SQLite
    // snapshot, so vectors from a replacement model cannot score this query.
    const db = this.store.db;
    db.exec('BEGIN');
    let rows: Array<{ id: number; path: string; sha256: string; bytes: number; modifiedAt: string; indexedAt: string;
      startLine: number; endLine: number; vector: Uint8Array }>;
    try {
      const current = this.row(projectId);
      if (this.store.getKnowledgeSyncGeneration(projectId) !== generation || !current || current.generation !== generation ||
          !sameIdentity(current, row) || current.dimensions !== row.dimensions) throw new Error('SEMANTIC_INDEX_STALE');
      rows = db.prepare(`SELECT d.id,d.relative_path AS path,d.sha256,d.byte_length AS bytes,d.modified_at AS modifiedAt,
      d.indexed_at AS indexedAt,c.start_line AS startLine,c.end_line AS endLine,c.vector
      FROM knowledge_semantic_chunks c JOIN knowledge_documents d ON d.id=c.document_id AND d.project_id=c.project_id AND d.sha256=c.sha256
      WHERE c.project_id=? LIMIT ?`).all(projectId, MAX_CHUNKS + 1) as typeof rows;
      db.exec('COMMIT');
    } catch (error) { db.exec('ROLLBACK'); throw error; }
    if (rows.length > MAX_CHUNKS || rows.length * row.dimensions > MAX_FLOATS) throw new Error('SEMANTIC_INDEX_LIMIT');
    const qnorm = Math.hypot(...queryVector);
    if (!qnorm) throw new Error('INVALID_OLLAMA_RESPONSE');
    const ranked = rows.flatMap(item => {
      if (item.vector.byteLength !== row.dimensions * 4) return [];
      const bytes = Buffer.from(item.vector);
      let dot = 0, norm = 0;
      for (let i = 0; i < row.dimensions; i++) {
        const value = bytes.readFloatLE(i * 4);
        if (!Number.isFinite(value)) return [];
        dot += value * queryVector[i]!; norm += value * value;
      }
      const score = dot / (Math.sqrt(norm) * qnorm);
      return Number.isFinite(score) && score >= MIN_KNOWLEDGE_COSINE ? [{ item, score }] : [];
    }).sort((a, b) => b.score - a.score || a.item.id - b.item.id || a.item.startLine - b.item.startLine);
    const seen = new Set<number>();
    const seenContent = new Set<string>();
    const results: KnowledgeSearchResult[] = [];
    for (const { item } of ranked) {
      // Count distinct content toward the result limit. Duplicate files can
      // otherwise fill the window before fusion sees other relevant sources.
      if (seen.has(item.id) || seenContent.has(item.sha256)) continue;
      seen.add(item.id);
      const document = this.store.db.prepare('SELECT content FROM knowledge_documents WHERE id=? AND project_id=? AND sha256=?')
        .get(item.id, projectId, item.sha256) as { content: string } | undefined;
      if (!document) continue;
      seenContent.add(item.sha256);
      const excerpt = document.content.split(/\r\n|[\r\n]/u).slice(item.startLine - 1, item.endLine).join('\n').slice(0, 500);
      results.push({ sourceId: String(item.id), path: item.path, sha256: item.sha256, bytes: item.bytes, modifiedAt: item.modifiedAt,
        indexedAt: item.indexedAt, startLine: item.startLine, endLine: item.endLine, excerpt });
      if (results.length === 20) break;
    }
    return results;
  }

  /** Optional retrieval augmentation. An unavailable or stale local model never prevents lexical retrieval. */
  async retrieve(projectId: string, query: string, signal?: AbortSignal): Promise<KnowledgeSearchResult[]> {
    if (!this.client || !query.trim() || !this.row(projectId)) return [];
    // Interactive chat should remain responsive when a local model is cold or unavailable.
    const deadline = AbortSignal.timeout(2500);
    const bounded = signal ? AbortSignal.any([signal, deadline]) : deadline;
    try { return await this.search(projectId, query.slice(0, 200), bounded); }
    catch { signal?.throwIfAborted(); return []; }
  }
}

/** Reciprocal-rank fusion retains distinct content versions and bounds the final context candidates. */
export function fuseKnowledgeResults(lexical: KnowledgeSearchResult[], semantic: KnowledgeSearchResult[], limit = 4): KnowledgeSearchResult[] {
  const entries = new Map<string, { result: KnowledgeSearchResult; score: number; order: number }>();
  for (const results of [lexical, semantic]) {
    const seen = new Set<string>();
    for (const result of results) {
      const key = result.sha256;
      if (seen.has(key)) continue;
      seen.add(key);
      const rank = seen.size - 1;
      const entry = entries.get(key);
      if (entry) entry.score += 1 / (60 + rank + 1);
      else entries.set(key, { result, score: 1 / (60 + rank + 1), order: entries.size });
    }
  }
  return [...entries.values()].sort((a, b) => b.score - a.score || a.order - b.order).slice(0, limit).map(entry => entry.result);
}

export function semanticIndexFromEnvironment(store: Store, env: NodeJS.ProcessEnv): KnowledgeSemanticIndex {
  const endpoint = env.ECHA_OLLAMA_EMBEDDING_URL, model = env.ECHA_OLLAMA_EMBEDDING_MODEL;
  if (!endpoint && !model) return new KnowledgeSemanticIndex(store);
  if (!endpoint || !model) return new KnowledgeSemanticIndex(store, undefined, true);
  try { return new KnowledgeSemanticIndex(store, new OllamaEmbeddings({ endpoint, model })); }
  catch { return new KnowledgeSemanticIndex(store, undefined, true); }
}
