import assert from 'node:assert/strict';
import { test } from 'node:test';
import { introducedWorkspaceErrors } from '../src/workspace-diagnostic-comparison.js';
import type { SourceDiagnostic } from '../src/workspace-validation.js';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadNativeWorkspaceAddon } from '../src/native-workspace.js';
import { captureWorkspaceDirectoryIdentity } from '../src/workspace-boundary.js';
import { verifyWorkspaceProposal } from '../src/workspace-proposal-verification.js';

const diagnostic = (line: number | null, path: string | null = 'a.ts', column: number | null = 5): SourceDiagnostic =>
  ({ path, line, column, code: 2322, message: 'Incompatible types', severity: 'error' });

test('changed lines cannot inherit equal diagnostics, while unchanged lines can move', () => {
  const old = 'good\nbad\nend';
  assert.deepEqual(introducedWorkspaceErrors([diagnostic(2)], [diagnostic(3)], 'a.ts', old, 'inserted\ngood\nbad\nend'), []);
  assert.deepEqual(introducedWorkspaceErrors([diagnostic(2)], [diagnostic(2)], 'a.ts', old, 'good\nother bad\nend'), [diagnostic(2)]);
  assert.deepEqual(introducedWorkspaceErrors([diagnostic(2)], [diagnostic(2, 'a.ts', 7)], 'a.ts', old, old), [diagnostic(2, 'a.ts', 7)]);
});

test('diagnostics outside the edited file retain their location and multiplicity', () => {
  const old = [diagnostic(1, 'b.ts'), diagnostic(null, null)];
  const result = [...old, diagnostic(1, 'b.ts')];
  assert.deepEqual(introducedWorkspaceErrors(old, result, 'a.ts', 'old', 'new'), [diagnostic(1, 'b.ts')]);
  assert.deepEqual(introducedWorkspaceErrors([diagnostic(null)], [diagnostic(null)], 'a.ts', 'old', 'new'), [diagnostic(null)]);
});

test('large edits use bounded matching and conservatively report interior errors', () => {
  const before = Array.from({ length: 1100 }, (_, i) => `old ${i}`).join('\n');
  const after = Array.from({ length: 1100 }, (_, i) => `new ${i}`).join('\n');
  assert.deepEqual(introducedWorkspaceErrors([diagnostic(500)], [diagnostic(500)], 'a.ts', before, after), [diagnostic(500)]);
});

const addon = loadNativeWorkspaceAddon();
test('real compiler reports a replacement error with the same message as a previous error', { skip: !addon }, async () => {
  const root = mkdtempSync(join(tmpdir(), 'echa-diagnostic-comparison-'));
  const before = 'export const first: number = "bad";\n';
  const after = 'export const second: number = "bad";\n';
  const hash = (text: string) => createHash('sha256').update(text).digest('hex');
  try {
    writeFileSync(join(root, 'a.ts'), before);
    const identity = await captureWorkspaceDirectoryIdentity(root); assert.ok(identity);
    const capability = addon!.openWorkspaceRoot(identity.path, identity.device, identity.inode);
    try {
      const result = await verifyWorkspaceProposal(identity, capability, addon!, { id: 'proposal', path: 'a.ts', operation: 'replace',
        oldContent: before, newContent: after, originalSha256: hash(before), updatedSha256: hash(after), state: 'pending',
        expiresAt: new Date(Date.now() + 60_000).toISOString() }, new AbortController().signal);
      assert.equal(result.baselineErrors, 1);
      assert.equal(result.resultingErrors, 1);
      assert.equal(result.introducedErrors, 1);
      assert.equal(result.diagnostics[0]?.code, 2322);
    } finally { capability.close?.(); }
  } finally { rmSync(root, { recursive: true, force: true }); }
});
