import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtemp, rm, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createApi } from '../src/api.js';
import { synchronizeProjectKnowledge } from '../src/knowledge-index.js';
import { verifiedKnowledgeSearch } from '../src/knowledge-search-verification.js';
import { Store } from '../src/storage.js';

test('search fences results when a sync changes the generation during retrieval', async () => {
  const root = await mkdtemp(join(tmpdir(), 'echa-knowledge-fence-'));
  const store = new Store(':memory:'), project = store.createProject('Fence');
  try {
    await writeFile(join(root, 'guide.md'), 'Latency is 24 milliseconds.');
    await synchronizeProjectKnowledge(store, project.id, root);
    const candidates = store.searchKnowledgeDocuments(project.id, 'latency')!;
    await assert.rejects(verifiedKnowledgeSearch(store, project.id, async () => {
      await writeFile(join(root, 'guide.md'), 'Latency is 25 milliseconds.');
      await synchronizeProjectKnowledge(store, project.id, root);
      return candidates;
    }, async () => root), /KNOWLEDGE_SEARCH_CONFLICT/u);
  } finally { store.close(); await rm(root, { recursive: true, force: true }); }
});

test('search withholds results when the permitted workspace boundary changes during verification', async () => {
  const root = await mkdtemp(join(tmpdir(), 'echa-knowledge-boundary-'));
  const store = new Store(':memory:'), project = store.createProject('Boundary');
  try {
    await writeFile(join(root, 'guide.md'), 'Latency is 24 milliseconds.');
    await synchronizeProjectKnowledge(store, project.id, root);
    let checks = 0;
    const result = await verifiedKnowledgeSearch(store, project.id,
      () => store.searchKnowledgeDocuments(project.id, 'latency'),
      async () => ++checks === 1 ? root : tmpdir());
    assert.deepEqual(result, { results: [], staleCount: 1, needsSync: true });
    const controller = new AbortController(); controller.abort();
    await assert.rejects(verifiedKnowledgeSearch(store, project.id, () => [], async () => root, controller.signal));
  } finally { store.close(); await rm(root, { recursive: true, force: true }); }
});

test('authenticated search reserves candidates for current sources behind changed files', async () => {
  const root = await mkdtemp(join(tmpdir(), 'echa-knowledge-reserve-'));
  const previous = process.env.ECHA_WORKSPACE_ROOT; process.env.ECHA_WORKSPACE_ROOT = root;
  const store = new Store(':memory:'), project = store.createProject('Reserve'), other = store.createProject('Other');
  const token = randomBytes(32).toString('hex');
  const app = createApi(store, token);
  try {
    for (let i = 0; i < 22; i++) await writeFile(join(root, `a-${String(i).padStart(2, '0')}.md`), 'Latency measurements.');
    await writeFile(join(root, 'z-current.md'), 'Latency measurements are current.');
    await synchronizeProjectKnowledge(store, project.id, root);
    for (let i = 0; i < 22; i++) await unlink(join(root, `a-${String(i).padStart(2, '0')}.md`));
    const headers = { authorization: `Bearer ${token}` };
    const response = await app.request(`/v1/projects/${project.id}/knowledge/search?q=latency`, { headers });
    assert.equal(response.status, 200);
    assert.match(response.headers.get('cache-control') ?? '', /no-store/u);
    const body = await response.json() as { results: Array<{ path: string }>; staleCount: number; needsSync: boolean };
    assert.deepEqual(body.results.map(result => result.path), ['z-current.md']);
    assert.equal(body.staleCount, 22); assert.equal(body.needsSync, true);
    const isolated = await app.request(`/v1/projects/${other.id}/knowledge/search?q=latency`, { headers });
    assert.deepEqual((await isolated.json() as { results: unknown[] }).results, []);
  } finally {
    app.dispose(); store.close(); await rm(root, { recursive: true, force: true });
    if (previous === undefined) delete process.env.ECHA_WORKSPACE_ROOT; else process.env.ECHA_WORKSPACE_ROOT = previous;
  }
});
