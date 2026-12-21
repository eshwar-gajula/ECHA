import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { loadNativeWorkspaceAddon } from '../src/native-workspace.js';
import { captureWorkspaceDirectoryIdentity } from '../src/workspace-boundary.js';
import { listWorkspaceDirectory } from '../src/workspace-browser.js';
import { captureWorkspaceSnapshot } from '../src/workspace-snapshot.js';
import { reviewWorkspaceEvidence } from '../src/independent-workspace-review.js';
import { validateWorkspaceSources } from '../src/workspace-validation.js';

const addon = loadNativeWorkspaceAddon();

test('linked source trees make native verification incomplete without following the link', { skip: !addon }, async () => {
  const parent = mkdtempSync(join(tmpdir(), 'echa-snapshot-reparse-'));
  const root = join(parent, 'workspace'), outside = join(parent, 'outside');
  mkdirSync(root); mkdirSync(outside);
  writeFileSync(join(root, 'safe.ts'), 'export const safe = 1;');
  writeFileSync(join(outside, 'hidden.ts'), 'eval("hidden");');
  try {
    const identity = (await captureWorkspaceDirectoryIdentity(root))!;
    const capability = addon!.openWorkspaceRoot(identity.path, identity.device, identity.inode);
    try {
      const signal = new AbortController().signal;
      // An ignored dependency junction is outside the bounded verification policy.
      symlinkSync(outside, join(root, 'node_modules'), process.platform === 'win32' ? 'junction' : 'dir');
      assert.equal((await captureWorkspaceSnapshot(identity, capability, addon!, signal, 'typescript')).truncated, false);
      symlinkSync(outside, join(root, 'linked-source'), process.platform === 'win32' ? 'junction' : 'dir');
      const listing = await listWorkspaceDirectory(identity, capability, addon!, '', signal);
      assert.equal(listing.truncated, true);
      assert.deepEqual(listing.entries.map(entry => entry.path), ['safe.ts']);
      for (const kind of ['typescript', 'node-tests'] as const) {
        const snapshot = await captureWorkspaceSnapshot(identity, capability, addon!, signal, kind);
        assert.equal(snapshot.truncated, true);
        assert.deepEqual(Object.keys(snapshot.files), ['safe.ts']);
      }
      const validation = await validateWorkspaceSources(identity, capability, addon!, signal, true);
      assert.equal(validation.truncated, true);
      assert.equal(validation.build?.success, false, 'an incomplete source tree cannot produce a successful build receipt');
      const review = await reviewWorkspaceEvidence(identity, capability, addon!, [], signal);
      assert.equal(review.truncated, true);
      assert.equal(review.findings.length, 0, 'the linked target is never read');
    } finally { capability.close?.(); }
  } finally { rmSync(parent, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); }
});
