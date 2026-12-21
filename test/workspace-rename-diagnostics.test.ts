import assert from 'node:assert/strict';
import { test } from 'node:test';
import { countIntroducedRenameDiagnostics, type RenameDiagnostic } from '../src/workspace-rename-diagnostics.js';

const diagnostic = (start: number | null, path = 'a.ts'): RenameDiagnostic => ({ path, start, code: 2322, message: 'Type mismatch' });

test('rename diagnostic comparison translates offsets through multiple edits', () => {
  const edits = [{ path: 'a.ts', start: 2, length: 3, newText: 'longer' }, { path: 'a.ts', start: 12, length: 4, newText: 'x' }];
  assert.equal(countIntroducedRenameDiagnostics([diagnostic(8), diagnostic(20)], [diagnostic(11), diagnostic(20)], edits), 0);
  assert.equal(countIntroducedRenameDiagnostics([diagnostic(8)], [diagnostic(8)], edits), 1);
});

test('renamed spans cannot hide new errors and duplicates remain distinct', () => {
  const edits = [{ path: 'a.ts', start: 2, length: 3, newText: 'next' }];
  assert.equal(countIntroducedRenameDiagnostics([diagnostic(3)], [diagnostic(3)], edits), 1);
  assert.equal(countIntroducedRenameDiagnostics([diagnostic(3, 'b.ts'), diagnostic(null)],
    [diagnostic(3, 'b.ts'), diagnostic(3, 'b.ts'), diagnostic(null)], edits), 1);
});
