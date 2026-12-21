import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadNativeWorkspaceAddon } from '../src/native-workspace.js';
import { captureWorkspaceDirectoryIdentity } from '../src/workspace-boundary.js';
import { reviewWorkspaceEvidence } from '../src/independent-workspace-review.js';

const addon = loadNativeWorkspaceAddon();

test('independent review rejects source membership changes between its two snapshots', { skip: !addon }, async () => {
  const root = mkdtempSync(join(tmpdir(), 'echa-review-membership-'));
  try {
    writeFileSync(join(root, 'app.ts'), 'export const value = 1;');
    const identity = await captureWorkspaceDirectoryIdentity(root); assert.ok(identity);
    const capability = addon!.openWorkspaceRoot(identity.path, identity.device, identity.inode);
    try {
      for (const operation of ['add', 'remove'] as const) {
        const extra = join(root, 'extra.ts');
        if (operation === 'remove') writeFileSync(extra, 'export const extra = 2;');
        let listings = 0;
        const observed = new Proxy(capability, { get(target, property) {
          if (property === 'listDirectory') return async (...args: Parameters<typeof capability.listDirectory>) => {
            if (++listings === 2) {
              if (operation === 'add') writeFileSync(extra, 'export const extra = 2;');
              else unlinkSync(extra);
            }
            return target.listDirectory(...args);
          };
          const value: unknown = Reflect.get(target, property);
          return typeof value === 'function' ? value.bind(target) : value;
        } });
        await assert.rejects(reviewWorkspaceEvidence(identity, observed, addon!, [], new AbortController().signal), /WORKSPACE_REVIEW_CHANGED/u);
        if (operation === 'add') unlinkSync(extra);
      }
      const result = await reviewWorkspaceEvidence(identity, capability, addon!, [], new AbortController().signal);
      assert.equal(result.filesReviewed, 1);
    } finally { capability.close?.(); }
  } finally { rmSync(root, { recursive: true, force: true }); }
});
