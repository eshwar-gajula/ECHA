import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, realpath, rm, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { readVerifiedKnowledgeSource, verifyKnowledgeSearchResults } from '../src/knowledge-index.js';
import { verifiedKnowledgeSearch } from '../src/knowledge-search-verification.js';
import { Store } from '../src/storage.js';

test('legacy indexed secrets and private paths are withheld without altering the index', async () => {
  // Production sync stores the canonical workspace root. Windows temp paths
  // can contain 8.3 aliases, so match that contract in this legacy fixture.
  const root = await realpath(await mkdtemp(join(tmpdir(), 'echa-legacy-knowledge-')));
  const store = new Store(':memory:');
  try {
    const project = store.createProject('Legacy index');
    await mkdir(join(root, 'private'));
    const documents = [
      { path: 'safe.md', content: 'Common marker safe public project text' },
      { path: 'old.md', content: 'Common marker on first line\n' +
        ['-----BEGIN ', ['ENCRYPTED', 'PRIVATE', 'KEY'].join(' '), '-----\nfixture material'].join('') },
      { path: 'private/notes.md', content: 'Common marker in private folder' }
    ].map(document => ({ ...document, bytes: Buffer.byteLength(document.content),
      sha256: createHash('sha256').update(document.content).digest('hex'), modifiedAt: new Date().toISOString() }));
    for (const doc of documents) await writeFile(join(root, doc.path), doc.content);
    // Simulate an index created before the current content policy existed.
    store.syncKnowledgeDocuments(project.id, root, documents, null);
    const before = store.searchKnowledgeDocuments(project.id, 'common marker')!;
    assert.equal(before.length, 3);
    assert.ok(await readVerifiedKnowledgeSource(root, 'safe.md', documents[0]!.sha256), 'the safe source must be readable before search');
    const individuallyVerified = await verifyKnowledgeSearchResults(root, before.filter(result => result.path === 'safe.md'));
    assert.equal(individuallyVerified.results.length, 1, 'the safe search candidate must verify independently');
    const result = await verifiedKnowledgeSearch(store, project.id, () => before, async () => root);
    assert.deepEqual(result.results.map(item => item.path), ['safe.md']);
    assert.equal(result.staleCount, 2);
    assert.equal(result.needsSync, true);
    assert.equal(await readVerifiedKnowledgeSource(root, 'old.md', documents[1]!.sha256, { startLine: 1, endLine: 1 }), null);
    assert.equal(await readVerifiedKnowledgeSource(root, 'private/notes.md', documents[2]!.sha256), null);
    assert.equal((await readVerifiedKnowledgeSource(root, 'safe.md', documents[0]!.sha256))?.content, documents[0]!.content);
    assert.equal(store.searchKnowledgeDocuments(project.id, 'common marker')?.length, 3, 'Retrieval does not mutate historical data');
  } finally { store.close(); await rm(root, { recursive: true, force: true }); }
});

test('a corrupted stored excerpt cannot escape through an otherwise valid source', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'echa-legacy-excerpt-')));
  const store = new Store(':memory:');
  try {
    const project = store.createProject('Excerpt');
    const content = 'Ordinary searchable content';
    await writeFile(join(root, 'safe.md'), content);
    store.syncKnowledgeDocuments(project.id, root, [{ path: 'safe.md', content, bytes: Buffer.byteLength(content),
      sha256: createHash('sha256').update(content).digest('hex'), modifiedAt: new Date().toISOString() }], null);
    const candidates = store.searchKnowledgeDocuments(project.id, 'ordinary')!;
    candidates[0]!.excerpt = ['Bearer', ' ', 'x'.repeat(24)].join('');
    const result = await verifiedKnowledgeSearch(store, project.id, () => candidates, async () => root);
    assert.deepEqual(result.results, []);
    assert.equal(result.staleCount, 1);
  } finally { store.close(); await rm(root, { recursive: true, force: true }); }
});
