import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { prepareRenameProposal, validRenameProposal } from '../src/workspace-rename-proposal.js';
import { previewWorkspaceRename } from '../src/workspace-rename-preview.js';
import { loadNativeWorkspaceAddon } from '../src/native-workspace.js';
import { captureWorkspaceDirectoryIdentity } from '../src/workspace-boundary.js';
import { specialistAllowsTool } from '../src/specialists.js';

const addon = loadNativeWorkspaceAddon();
test('rename proposal validates complete preview binding and specialist permission', () => {
  const input = { path: 'model.ts', symbolPath: 'model.ts', line: 1, column: 14, newName: 'quantity', expectedSha256: 'a'.repeat(64), sourceFingerprint: 'b'.repeat(64) };
  assert.equal(validRenameProposal(input), true);
  for (const change of [{ path: '../model.ts' }, { symbolPath: 'private/model.ts' }, { newName: 'class' }, { sourceFingerprint: '' }, { extra: true }]) {
    assert.equal(validRenameProposal({ ...input, ...change }), false);
  }
  assert.equal(specialistAllowsTool('engineering', 'workspace_proposeRenameFile'), true);
  assert.equal(specialistAllowsTool('review', 'workspace_proposeRenameFile'), false);
});

test('native rename preparation binds exact file and snapshot hashes, without writing', { skip: !addon }, async () => {
  const root = mkdtempSync(join(tmpdir(), 'echa-rename-proposal-'));
  const model = 'export const amount = 3;\nexport const next = amount + 1;';
  const use = 'import { amount } from "./model.js"; export const result = amount;';
  writeFileSync(join(root, 'model.ts'), model); writeFileSync(join(root, 'use.ts'), use);
  const signal = new AbortController().signal;
  try {
    const identity = await captureWorkspaceDirectoryIdentity(root); assert.ok(identity);
    const capability = addon!.openWorkspaceRoot(identity.path, identity.device, identity.inode);
    try {
      const anchor = { path: 'model.ts', line: 1, column: 14, newName: 'quantity' };
      const preview = await previewWorkspaceRename(identity, capability, addon!, anchor, signal);
      const expectedSha256 = createHash('sha256').update(use).digest('hex');
      const input = { ...anchor, symbolPath: anchor.path, path: 'use.ts', expectedSha256, sourceFingerprint: preview.sourceFingerprint };
      const proposal = await prepareRenameProposal(identity, capability, addon!, input, signal);
      assert.equal(proposal.content, 'import { quantity } from "./model.js"; export const result = quantity;');
      assert.equal(proposal.updatedSha256, createHash('sha256').update(proposal.content).digest('hex'));
      assert.equal(readFileSync(join(root, 'use.ts'), 'utf8'), use);
      await assert.rejects(prepareRenameProposal(identity, capability, addon!, { ...input, expectedSha256: '0'.repeat(64) }, signal), /PATCH_PRECONDITION_FAILED/u);
      writeFileSync(join(root, 'unrelated.ts'), 'export const other = 1;');
      await assert.rejects(prepareRenameProposal(identity, capability, addon!, input, signal), /PATCH_PRECONDITION_FAILED/u);
      assert.equal(readFileSync(join(root, 'model.ts'), 'utf8'), model);
    } finally { capability.close?.(); }
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('native rename proposal rejects compiler errors introduced by a rename', { skip: !addon }, async () => {
  const root = mkdtempSync(join(tmpdir(), 'echa-rename-diagnostics-'));
  const source = 'export function f(value: number) { return value; }';
  writeFileSync(join(root, 'model.ts'), source);
  const signal = new AbortController().signal;
  try {
    const identity = await captureWorkspaceDirectoryIdentity(root); assert.ok(identity);
    const capability = addon!.openWorkspaceRoot(identity.path, identity.device, identity.inode);
    try {
      const anchor = { path: 'model.ts', line: 1, column: 19, newName: 'eval' };
      const preview = await previewWorkspaceRename(identity, capability, addon!, anchor, signal);
      assert.equal(preview.diagnostics.introducedErrors, 1);
      await assert.rejects(prepareRenameProposal(identity, capability, addon!, { ...anchor, symbolPath: anchor.path,
        expectedSha256: createHash('sha256').update(source).digest('hex'), sourceFingerprint: preview.sourceFingerprint }, signal), /WORKSPACE_RENAME_DIAGNOSTICS/u);
      assert.equal(readFileSync(join(root, 'model.ts'), 'utf8'), source);
    } finally { capability.close?.(); }
  } finally { rmSync(root, { recursive: true, force: true }); }
});
