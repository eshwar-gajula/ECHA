import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { readVerifiedKnowledgeSource, synchronizeProjectKnowledge } from '../src/knowledge-index.js';
import { Store } from '../src/storage.js';

test('source previews use the same line numbering as search for mixed newline styles', async () => {
  const root = await mkdtemp(join(tmpdir(), 'echa-knowledge-lines-'));
  const store = new Store(':memory:');
  const project = store.createProject('Line locations');
  try {
    await writeFile(join(root, 'mixed.md'), 'Introduction\rFirst section\r\nCopper turbine evidence\nConclusion');
    await synchronizeProjectKnowledge(store, project.id, root);
    const [result] = store.searchKnowledgeDocuments(project.id, 'copper turbine') ?? [];
    assert.ok(result);
    assert.equal(result.endLine, 4);
    const source = await readVerifiedKnowledgeSource(root, result.path, result.sha256, { startLine: 3, endLine: 3 });
    assert.ok(source);
    assert.equal(source.lineCount, 4);
    assert.equal(source.content, 'Copper turbine evidence');
    assert.equal(source.startLine, 3);
    assert.equal(source.endLine, 3);
    const preview = await readVerifiedKnowledgeSource(root, result.path, result.sha256, result);
    assert.equal(preview?.content, 'Introduction\nFirst section\nCopper turbine evidence\nConclusion');
  } finally {
    store.close();
    await rm(root, { recursive: true, force: true });
  }
});
