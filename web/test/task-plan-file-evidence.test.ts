import assert from 'node:assert/strict';
import test from 'node:test';
import { planEvidenceHashResult } from '../src/ui/task-plan-file-evidence';

const check = { kind: 'workspace-file-sha256' as const, path: 'src/app.ts', sha256: '' };
const file = { path: 'src/app.ts', sha256: 'a'.repeat(64), text: 'fixture', bytes: 7 };

test('workspace evidence hashes fill only the originally requested unchanged file check', () => {
  assert.equal(planEvidenceHashResult(check, check, file), 'apply');
  assert.equal(planEvidenceHashResult(check, { ...check, path: 'src/other.ts' }, file), 'changed');
  assert.equal(planEvidenceHashResult(check, { ...check, sha256: 'b'.repeat(64) }, file), 'changed');
  assert.equal(planEvidenceHashResult(check, undefined, file), 'changed');
  assert.equal(planEvidenceHashResult(check, check, { ...file, path: 'src/other.ts' }), 'invalid');
  assert.equal(planEvidenceHashResult(check, check, { ...file, sha256: 'bad' }), 'invalid');
});
