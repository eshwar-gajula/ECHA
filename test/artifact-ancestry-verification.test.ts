import assert from 'node:assert/strict';
import test from 'node:test';
import { Store } from '../src/storage.js';
import { verifyArtifactAncestry } from '../src/artifact-ancestry-verification.js';
import { decodeProjectArtifactContent, encodeProjectArtifactContent } from '../src/artifacts.js';

test('artifact text round trips preserve UTF-8 BOM and verified revision hashes', () => {
  const store = new Store(':memory:');
  try {
    const content = '\uFEFFA document with Unicode 📝';
    const bytes = encodeProjectArtifactContent(content)!;
    assert.equal(decodeProjectArtifactContent(bytes), content);
    assert.deepEqual(encodeProjectArtifactContent(decodeProjectArtifactContent(bytes)), bytes);
    const project = store.createProject('BOM');
    const conversation = store.createConversation(project.id, 'Source');
    const message = store.addMessage(project.id, conversation.id, 'assistant', content);
    const artifact = store.createProjectArtifactFromMessage(project.id, conversation.id, message.id, 'initial')!.artifact;
    const saved = store.saveProjectArtifactVersion(project.id, artifact.id, { content, expectedVersion: 1,
      expectedSha256: artifact.sha256 }, 'bom-revision')!.artifact;
    assert.equal(saved.content, content);
    assert.equal(store.verifyProjectArtifactVersion(project.id, artifact.id, saved.version)?.outcome, 'passed');
  } finally { store.close(); }
});

test('descendant receipts reject corrupt ancestor bytes and broken links in their own project', () => {
  const store = new Store(':memory:');
  try {
    const project = store.createProject('Ancestry'), foreign = store.createProject('Other');
    const conversation = store.createConversation(project.id, 'Source');
    const message = store.addMessage(project.id, conversation.id, 'assistant', 'Original source');
    const first = store.createProjectArtifactFromMessage(project.id, conversation.id, message.id, 'create')!.artifact;
    const second = store.saveProjectArtifactVersion(project.id, first.id, { content: 'Second source', expectedVersion: 1,
      expectedSha256: first.sha256 }, 'second')!.artifact;
    const third = store.saveProjectArtifactVersion(project.id, first.id, { content: 'Third source', expectedVersion: 2,
      expectedSha256: second.sha256 }, 'third')!.artifact;
    assert.equal(store.verifyProjectArtifactVersion(project.id, first.id, 3)?.outcome, 'passed');
    assert.equal(verifyArtifactAncestry(store.db, foreign.id, first.id, 3), false);
    store.db.prepare('UPDATE project_artifact_versions SET content=? WHERE project_id=? AND artifact_id=? AND version=1')
      .run(Buffer.alloc(first.byteLength, 65), project.id, first.id);
    const receipt = store.verifyProjectArtifactVersion(project.id, first.id, 3)!;
    assert.equal(receipt.outcome, 'failed');
    assert.equal(receipt.checks.content, true);
    assert.equal(receipt.checks.current, true);
    assert.equal(receipt.checks.ancestry, false);
    assert.equal(receipt.actualSha256, third.sha256);
    store.db.prepare('UPDATE project_artifact_versions SET content=? WHERE project_id=? AND artifact_id=? AND version=1')
      .run(Buffer.from('Original source'), project.id, first.id);
    store.db.prepare('UPDATE project_artifact_versions SET base_sha256=? WHERE project_id=? AND artifact_id=? AND version=2')
      .run('a'.repeat(64), project.id, first.id);
    assert.equal(store.verifyProjectArtifactVersion(project.id, first.id, 3)?.checks.ancestry, false);
  } finally { store.close(); }
});

test('ancestry verification refuses unbounded histories and malformed version inputs', () => {
  const store = new Store(':memory:');
  try {
    for (const version of [0, -1, 1.5, 129, 1_000_000, NaN]) {
      assert.equal(verifyArtifactAncestry(store.db, 'project', 'artifact', version), false);
    }
  } finally { store.close(); }
});
