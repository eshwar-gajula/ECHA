import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fuseKnowledgeResults, KnowledgeSemanticIndex, semanticIndexFromEnvironment } from '../src/knowledge-semantic.js';
import { Store, type KnowledgeDocumentInput } from '../src/storage.js';

const identity = { model: 'fixture:latest', digest: 'a'.repeat(64) };
const document = (path: string, content: string): KnowledgeDocumentInput => ({
  path, content, sha256: createHash('sha256').update(content).digest('hex'),
  bytes: Buffer.byteLength(content), modifiedAt: new Date().toISOString()
});

function fixture() {
  const directory = mkdtempSync(join(tmpdir(), 'echa-semantic-'));
  const db = join(directory, 'store.db');
  const store = new Store(db);
  let digest = identity.digest;
  let beforeEmbed: (() => void) | undefined;
  const client = {
    async resolveIdentity() { return { ...identity, digest }; },
    async embed(texts: readonly string[]) {
      beforeEmbed?.();
      return { identity: { ...identity, digest }, dimensions: 2,
        vectors: texts.map(text => /car|vehicle|automobile/iu.test(text) ? [1, 0] : [0, 1]) };
    }
  };
  const index = new KnowledgeSemanticIndex(store, client);
  const project = store.createProject('One'), other = store.createProject('Two');
  const sync = (id: string, documents: KnowledgeDocumentInput[]) =>
    store.syncKnowledgeDocuments(id, directory, documents, store.getKnowledgeSyncGeneration(id) ?? null);
  return { directory, db, store, index, client, project, other, sync,
    changeDigest() { digest = 'b'.repeat(64); }, onEmbed(callback: () => void) { beforeEmbed = callback; },
    close() { store.close(); rmSync(directory, { recursive: true, force: true }); } };
}

test('semantic retrieval ranks across synonyms, persists vectors and isolates projects', async () => {
  const f = fixture();
  try {
    f.sync(f.project.id, [document('cars.md', 'An automobile is parked.'), document('food.md', 'Fresh apples and pears.')]);
    f.sync(f.other.id, [document('private.md', 'A private vehicle.')]);
    assert.equal((await f.index.status(f.project.id)).state, 'missing');
    const built = await f.index.build(f.project.id);
    assert.equal(built.state, 'ready'); assert.equal(built.chunks, 2);
    const results = await f.index.search(f.project.id, 'car');
    assert.equal(results[0]?.path, 'cars.md');
    assert.ok(results.every(result => result.path !== 'private.md'));
    const reopened = new Store(f.db, undefined, { recoverTerminalSessions: false });
    try {
      const persisted = new KnowledgeSemanticIndex(reopened, f.client);
      assert.equal((await persisted.status(f.project.id)).state, 'ready');
      assert.equal((await persisted.search(f.project.id, 'car'))[0]?.sha256, results[0]?.sha256);
    } finally { reopened.close(); }
    await assert.rejects(f.index.search(f.other.id, 'car'), /STALE/);
  } finally { f.close(); }
});

test('changed model or source generation invalidates vectors and a concurrent sync cannot publish a build', async () => {
  const f = fixture();
  try {
    f.sync(f.project.id, [document('a.md', 'A vehicle.')]);
    await f.index.build(f.project.id);
    f.changeDigest();
    assert.equal((await f.index.status(f.project.id)).state, 'stale');
    await assert.rejects(f.index.search(f.project.id, 'car'), /STALE/);
    f.onEmbed(() => f.sync(f.project.id, [document('a.md', 'A new vehicle.')]));
    await assert.rejects(f.index.build(f.project.id), /CONFLICT/);
    assert.equal((await f.index.status(f.project.id)).state, 'stale');
    f.store.clearKnowledgeIndex(f.project.id);
    assert.equal((await f.index.status(f.project.id)).state, 'missing');
    assert.equal(Number(f.store.db.prepare('SELECT count(*) AS n FROM knowledge_semantic_chunks').get()?.n), 0);
  } finally { f.close(); }
});

test('knowledge status rejects corrupt vectors and stale source versions', async () => {
  const f = fixture();
  try {
    f.sync(f.project.id, [document('a.md', 'A vehicle.')]);
    await f.index.build(f.project.id);
    assert.equal((await f.index.status(f.project.id)).state, 'ready');
    const invalid = Buffer.alloc(8); invalid.writeFloatLE(NaN);
    for (const bytes of [Buffer.alloc(8), Buffer.alloc(1), invalid]) {
      f.store.db.prepare('UPDATE knowledge_semantic_chunks SET vector=? WHERE project_id=?').run(bytes, f.project.id);
      assert.equal((await f.index.status(f.project.id)).state, 'stale');
    }
    await f.index.build(f.project.id);
    f.store.db.prepare('UPDATE knowledge_semantic_chunks SET sha256=? WHERE project_id=?').run('b'.repeat(64), f.project.id);
    assert.equal((await f.index.status(f.project.id)).state, 'stale');
  } finally { f.close(); }
});

test('knowledge status rechecks generation after asynchronous model discovery', async () => {
  const f = fixture();
  try {
    f.sync(f.project.id, [document('a.md', 'A vehicle.')]);
    await f.index.build(f.project.id);
    const delayed = new KnowledgeSemanticIndex(f.store, { ...f.client, async resolveIdentity() {
      f.sync(f.project.id, [document('a.md', 'A changed vehicle.')]);
      return identity;
    } });
    assert.equal((await delayed.status(f.project.id)).state, 'stale');
  } finally { f.close(); }
});

test('a concurrent same-generation index rebuild cannot score a query using another model digest', async () => {
  const f = fixture();
  try {
    f.sync(f.project.id, [document('cars.md', 'An automobile is parked.')]);
    await f.index.build(f.project.id);
    const embed = f.client.embed.bind(f.client);
    let release!: () => void;
    const waiting = new Promise<void>(resolve => { release = resolve; });
    let entered!: () => void;
    const started = new Promise<void>(resolve => { entered = resolve; });
    const delayed = new KnowledgeSemanticIndex(f.store, {
      resolveIdentity: f.client.resolveIdentity.bind(f.client),
      async embed(texts) { const result = await embed(texts); entered(); await waiting; return result; }
    });
    const query = delayed.search(f.project.id, 'car');
    await started;
    try { f.changeDigest(); await f.index.build(f.project.id); }
    finally { release(); }
    await assert.rejects(query, /SEMANTIC_INDEX_STALE/u);
    assert.equal((await f.index.search(f.project.id, 'car'))[0]?.path, 'cars.md');
  } finally { f.close(); }
});

test('disabled, cancelled and malformed embedding operations fail without replacing a valid index', async () => {
  const f = fixture();
  try {
    f.sync(f.project.id, [document('a.md', 'A vehicle.')]);
    const disabled = new KnowledgeSemanticIndex(f.store);
    assert.equal((await disabled.status(f.project.id)).configured, false);
    await assert.rejects(disabled.build(f.project.id), /NOT_CONFIGURED/);
    await f.index.build(f.project.id);
    const controller = new AbortController(); controller.abort();
    await assert.rejects(f.index.build(f.project.id, controller.signal));
    const bad = new KnowledgeSemanticIndex(f.store, { ...f.client,
      async embed() { return { identity, dimensions: 2, vectors: [[NaN, 1]] }; } });
    await assert.rejects(bad.build(f.project.id), /INVALID_OLLAMA_RESPONSE/);
    assert.equal((await f.index.status(f.project.id)).state, 'ready');
    await assert.rejects(f.index.search(f.project.id, 'x'.repeat(201)), /INVALID_KNOWLEDGE_QUERY/);
  } finally { f.close(); }
});

test('oversized lines are skipped and fusion deduplicates exact source versions', async () => {
  const f = fixture();
  try {
    f.sync(f.project.id, [document('long.md', 'x'.repeat(2001) + '\nA vehicle.\n')]);
    await f.index.build(f.project.id);
    const found = await f.index.search(f.project.id, 'car');
    assert.equal(found[0]?.startLine, 2);
    const first = found[0]!;
    const otherVersion = { ...first, sha256: 'b'.repeat(64) };
    assert.deepEqual(fuseKnowledgeResults([first, first], [first, otherVersion]), [first, otherVersion]);
    f.store.db.prepare('UPDATE knowledge_semantic_chunks SET vector=? WHERE project_id=?').run(Buffer.from([1]), f.project.id);
    assert.deepEqual(await f.index.search(f.project.id, 'car'), []);
  } finally { f.close(); }
});

test('semantic result limits count distinct content and preserve deterministic scoped citations', async () => {
  const f = fixture();
  try {
    const duplicates = Array.from({ length: 25 }, (_, i) => document(`copy-${i}.md`, 'A vehicle.'));
    const distinct = document('distinct.md', 'Another vehicle.');
    f.sync(f.project.id, [...duplicates, distinct]);
    f.sync(f.other.id, [document('other.md', 'Private vehicle.')]);
    await f.index.build(f.project.id);
    await f.index.build(f.other.id);
    const found = await f.index.search(f.project.id, 'car');
    assert.deepEqual(found.map(item => item.sha256), [duplicates[0]!.sha256, distinct.sha256]);
    assert.deepEqual(found.map(item => item.path), ['copy-0.md', 'distinct.md']);
    assert.deepEqual(await f.index.search(f.project.id, 'car'), found);
    assert.equal(found[1]?.startLine, 1);
    assert.equal(found[1]?.excerpt, 'Another vehicle.');
    assert.deepEqual((await f.index.search(f.other.id, 'car')).map(item => item.path), ['other.md']);
  } finally { f.close(); }
});

test('invalid configuration disables semantic retrieval without disabling the application', async () => {
  const f = fixture();
  try {
    const index = semanticIndexFromEnvironment(f.store, { ECHA_OLLAMA_EMBEDDING_URL: 'https://example.com',
      ECHA_OLLAMA_EMBEDDING_MODEL: 'fixture:latest' });
    assert.deepEqual(await index.status(f.project.id), { state: 'missing', configured: false, configurationError: true });
    await assert.rejects(index.build(f.project.id), /NOT_CONFIGURED/);
    assert.deepEqual(await index.retrieve(f.project.id, 'car'), []);
  } finally { f.close(); }
});

test('only an explicit build warms the local model and repeated builds replace rather than duplicate vectors', async () => {
  const f = fixture();
  const calls: string[][] = [];
  const index = new KnowledgeSemanticIndex(f.store, { ...f.client,
    async embed(texts, signal) { calls.push([...texts]); return f.client.embed(texts); } });
  try {
    f.sync(f.project.id, [document('private.md', 'Project-specific document content.')]);
    await index.status(f.project.id);
    assert.deepEqual(await index.retrieve(f.project.id, 'anything'), []);
    assert.equal(calls.length, 0);
    await index.build(f.project.id);
    assert.deepEqual(calls[0], ['Local semantic index readiness check.']);
    assert.deepEqual(calls[1], ['Project-specific document content.']);
    await index.build(f.project.id);
  assert.equal(calls.length, 3, 'unchanged chunks reuse their identity-bound vectors');
    assert.equal(Number(f.store.db.prepare('SELECT count(*) AS n FROM knowledge_semantic_chunks WHERE project_id=?').get(f.project.id)?.n), 1);
  } finally { f.close(); }
});

test('incremental builds reuse unchanged chunks and re-embed changed content or model identities', async () => {
  const f = fixture();
  const calls: string[][] = [];
  const index = new KnowledgeSemanticIndex(f.store, { ...f.client,
    async embed(texts, signal) { calls.push([...texts]); return f.client.embed(texts); } });
  try {
    f.sync(f.project.id, [document('a.md', 'A vehicle.'), document('b.md', 'Fresh apples.')]);
    await index.build(f.project.id);
    calls.length = 0;
    f.sync(f.project.id, [document('a.md', 'A new vehicle.'), document('b.md', 'Fresh apples.')]);
    await index.build(f.project.id);
    assert.deepEqual(calls, [['Local semantic index readiness check.'], ['A new vehicle.']]);
    assert.equal((await index.search(f.project.id, 'car'))[0]?.path, 'a.md');
    calls.length = 0;
    f.changeDigest();
    await index.build(f.project.id);
    assert.deepEqual(calls[1], ['A new vehicle.', 'Fresh apples.']);
  } finally { f.close(); }
});

test('malformed cached vectors are regenerated before publication', async () => {
  const f = fixture();
  const calls: string[][] = [];
  const index = new KnowledgeSemanticIndex(f.store, { ...f.client,
    async embed(texts) { calls.push([...texts]); return f.client.embed(texts); } });
  try {
    f.sync(f.project.id, [document('a.md', 'A vehicle.')]);
    await index.build(f.project.id);
    f.store.db.prepare('UPDATE knowledge_semantic_chunks SET vector=? WHERE project_id=?')
      .run(Buffer.from([0, 0, 192, 127, 0, 0, 0, 0]), f.project.id);
    calls.length = 0;
    await index.build(f.project.id);
    assert.deepEqual(calls[1], ['A vehicle.']);
    assert.equal((await index.search(f.project.id, 'car'))[0]?.path, 'a.md');
  } finally { f.close(); }
});

test('warm-up cancellation, failure and changed identity preserve the previous index', async () => {
  const f = fixture();
  try {
    f.sync(f.project.id, [document('a.md', 'A vehicle.')]);
    const original = await f.index.build(f.project.id);
    const controller = new AbortController();
    const cancelled = new KnowledgeSemanticIndex(f.store, { ...f.client, async embed(_texts, signal) {
      controller.abort(); signal?.throwIfAborted(); throw new Error('unexpected');
    } });
    await assert.rejects(cancelled.build(f.project.id, controller.signal));
    const failed = new KnowledgeSemanticIndex(f.store, { ...f.client, async embed() { throw new Error('unavailable'); } });
    await assert.rejects(failed.build(f.project.id), /unavailable/);
    const changed = new KnowledgeSemanticIndex(f.store, { ...f.client, async embed() {
      return { identity: { ...identity, digest: 'b'.repeat(64) }, dimensions: 2, vectors: [[1, 0]] };
    } });
    await assert.rejects(changed.build(f.project.id), /OLLAMA_MODEL_CHANGED/);
    assert.equal((await f.index.status(f.project.id)).indexedAt, original.indexedAt);
    assert.equal((await f.index.search(f.project.id, 'car'))[0]?.path, 'a.md');
  } finally { f.close(); }
});

test('a model retag after the final batch cannot publish an index', async () => {
  const f = fixture();
  let calls = 0;
  const index = new KnowledgeSemanticIndex(f.store, { ...f.client,
    async resolveIdentity() { return { ...identity, digest: ++calls > 1 ? 'b'.repeat(64) : identity.digest }; } });
  try {
    f.sync(f.project.id, [document('a.md', 'A vehicle.')]);
    await assert.rejects(index.build(f.project.id), /OLLAMA_MODEL_CHANGED/);
    assert.equal((await f.index.status(f.project.id)).state, 'missing');
  } finally { f.close(); }
});
