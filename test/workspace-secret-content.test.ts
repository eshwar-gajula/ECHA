import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { synchronizeProjectKnowledge } from '../src/knowledge-index.js';
import { Store } from '../src/storage.js';
import { registerWorkspaceReadTool, ToolRegistry } from '../src/tools.js';
import { containsLikelySecretContent } from '../src/workspace-policy.js';

test('private keys and authentication headers are blocked from reads and knowledge indexing', async () => {
  const root = mkdtempSync(join(tmpdir(), 'echa-workspace-secret-content-'));
  const store = new Store(':memory:');
  try {
    const keyHeader = (kind: string) => ['-----BEGIN ', kind, '-----'].join('');
    const material = randomBytes(24).toString('base64');
    const secrets = [
      keyHeader(['ENCRYPTED', 'PRIVATE', 'KEY'].join(' ')) + '\n' + material,
      keyHeader(['PGP', 'PRIVATE', 'KEY', 'BLOCK'].join(' ')) + '\n' + material,
      ['Authorization', ': ', 'Basic', ' ', material].join(''),
      ['Bearer', ' ', material].join('')
    ];
    writeFileSync(join(root, 'notes.md'), 'Safe searchable project notes');
    for (const [index, value] of secrets.entries()) {
      assert.equal(containsLikelySecretContent(value), true);
      writeFileSync(join(root, `sample-${index}.md`), value);
    }
    assert.equal(containsLikelySecretContent('-----BEGIN PUBLIC KEY-----\npublic data\n-----END PUBLIC KEY-----'), false);
    const project = store.createProject('Scoped knowledge');
    const task = store.createTask(project.id, 'Inspect source');
    store.transitionTask(project.id, task.id, task.revision, 'running');
    const registry = new ToolRegistry(store);
    registerWorkspaceReadTool(registry, root);
    const grant = { projectId: project.id, scopes: ['workspace.read'], expiresAt: new Date(Date.now() + 60_000).toISOString() };
    for (const index of secrets.keys()) {
      await assert.rejects(registry.invoke(project.id, task.id, 'workspace.readText', { path: `sample-${index}.md` },
        `read-${index}`, grant, new AbortController().signal), /PRIVATE_CONTENT_BLOCKED/u);
    }
    await synchronizeProjectKnowledge(store, project.id, root);
    const indexed = store.db.prepare('SELECT relative_path AS path,content FROM knowledge_documents WHERE project_id=?').all(project.id);
    assert.deepEqual(indexed.map(row => row.path), ['notes.md']);
    assert.ok(!JSON.stringify(indexed).includes(material));
    assert.equal(store.searchKnowledgeDocuments(project.id, 'safe searchable').length, 1);
  } finally { store.close(); rmSync(root, { recursive: true, force: true }); }
});
