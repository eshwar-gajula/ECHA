import assert from 'node:assert/strict';
import { test } from 'node:test';
import { matchesArtifactSecretScan } from '../src/ui/artifact-secret-scan-validation';

test('only accepts scan results bound to the selected saved revision', () => {
  const expected = { projectId: 'project', artifactId: 'artifact', version: 2, sha256: 'a'.repeat(64) };
  const scan = { ...expected, method: 'credential-patterns-v1', findings: ['credential-pattern'] };
  assert.equal(matchesArtifactSecretScan(scan, expected), true);
  assert.equal(matchesArtifactSecretScan({ ...scan, findings: [] }, expected), true);
  for (const value of [null, {}, { ...scan, projectId: 'other' }, { ...scan, artifactId: 'other' },
    { ...scan, version: 1 }, { ...scan, sha256: 'b'.repeat(64) }, { ...scan, method: 'unknown' },
    { ...scan, findings: ['credential-pattern', 'credential-pattern'] }, { ...scan, findings: ['secret value'] }]) {
    assert.equal(matchesArtifactSecretScan(value, expected), false);
  }
});
