import assert from 'node:assert/strict';
import test from 'node:test';
import { ApiError, type KnowledgeSource } from '../src/api';
import { isMatchingWorkspaceSource, workspaceSourceError, type WorkspaceSourceReference } from '../src/ui/workspace-source-dialog';

const reference: WorkspaceSourceReference = { projectId: 'p', sourceId: '1', sha256: 'a'.repeat(64), startLine: 4, endLine: 8 };
const source: KnowledgeSource = { sourceId: reference.sourceId, sha256: reference.sha256, startLine: 4, endLine: 8,
  path: 'src/file.ts', bytes: 32, modifiedAt: '', indexedAt: '', lineCount: 12, content: 'sample' };

test('workspace preview requires the exact source, version and requested range', () => {
  assert.equal(isMatchingWorkspaceSource(source, reference), true);
  for (const changed of [{ sourceId: '2' }, { sha256: 'b'.repeat(64) }, { startLine: 3 }, { endLine: 9 }])
    assert.equal(isMatchingWorkspaceSource({ ...source, ...changed }, reference), false);
});

test('workspace preview errors give safe recovery guidance without internal details', () => {
  assert.match(workspaceSourceError(new ApiError(410, 'PRIVATE_PATH')), /changed/);
  assert.match(workspaceSourceError(new ApiError(404, 'PRIVATE_PATH')), /no longer available/);
  assert.doesNotMatch(workspaceSourceError(new Error('secret')), /secret/);
});
