import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { readVerifiedKnowledgeSource, scanWorkspaceDocuments, synchronizeProjectKnowledge } from '../src/knowledge-index.js';
import { verifiedKnowledgeSearch } from '../src/knowledge-search-verification.js';
import { Store } from '../src/storage.js';

test('knowledge sync and legacy retrieval honor workspace private-path rules even for innocuous content', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'echa-private-path-policy-')));
  const store = new Store(':memory:');
  const content = 'Shared marker for a project note.';
  try {
    await mkdir(join(root, 'api-key'));
    const privatePaths = ['api-key.md', 'refresh-token.md', 'access-key.md', 'api-key/note.md'];
    for (const path of privatePaths) await writeFile(join(root, path), content);
    await writeFile(join(root, 'public.md'), content);
    assert.deepEqual((await scanWorkspaceDocuments(root)).map(doc => doc.path), ['public.md']);
    const project = store.createProject('Knowledge privacy');
    await synchronizeProjectKnowledge(store, project.id, root);
    assert.deepEqual(store.searchKnowledgeDocuments(project.id, 'shared marker')?.map(doc => doc.path), ['public.md']);

    // Historical indexes may contain files created before the policy was aligned.
    const sha256 = createHash('sha256').update(content).digest('hex');
    store.syncKnowledgeDocuments(project.id, root, [...privatePaths, 'public.md'].map(path => ({
      path, content, sha256, bytes: Buffer.byteLength(content), modifiedAt: new Date().toISOString()
    })), store.getKnowledgeSyncGeneration(project.id)!);
    const result = await verifiedKnowledgeSearch(store, project.id,
      () => store.searchKnowledgeDocuments(project.id, 'shared marker'), async () => root);
    assert.deepEqual(result.results.map(doc => doc.path), ['public.md']);
    assert.equal(result.staleCount, privatePaths.length);
    for (const path of privatePaths) assert.equal(await readVerifiedKnowledgeSource(root, path, sha256), null);
  } finally { store.close(); await rm(root, { recursive: true, force: true }); }
});
