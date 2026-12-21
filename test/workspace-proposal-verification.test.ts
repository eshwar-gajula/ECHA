import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { verifyWorkspaceProposal } from '../src/workspace-proposal-verification.js';
import { loadNativeWorkspaceAddon } from '../src/native-workspace.js';
import { captureWorkspaceDirectoryIdentity } from '../src/workspace-boundary.js';
import { Store } from '../src/storage.js';
import { createApi } from '../src/api.js';
import { Harness } from '../src/harness.js';
import { ModelRegistry } from '../src/models.js';
import { generateGatewayOpenApi } from '../src/task-contracts.js';

const addon = loadNativeWorkspaceAddon();
const token = randomUUID();
const hash = (s: string) => createHash('sha256').update(s).digest('hex');

test('proposal verification is documented in the gateway OpenAPI contract', () => {
  const paths = generateGatewayOpenApi().paths;
  assert.ok('/v1/projects/{projectId}/patch-proposals/{proposalId}/verify' in paths);
});

test('authenticated proposal verification compiles an overlay without applying or approving it', { skip: !addon }, async () => {
  const root = mkdtempSync(join(tmpdir(), 'echa-proposal-verify-'));
  const store = new Store(':memory:');
  const original = 'export const value: number = 1;\n';
  writeFileSync(join(root, 'model.ts'), original);
  const registry = new ModelRegistry([]);
  const harness = new Harness(store, registry, root, undefined, undefined, addon);
  const app = createApi(store, token, registry, undefined, harness);
  const headers = { authorization: `Bearer ${token}` };
  try {
    const project = store.createProject('Verify proposal');
    const task = store.createTask(project.id, 'Verify a proposed change');
    store.transitionTask(project.id, task.id, task.revision, 'running');
    const identity = await captureWorkspaceDirectoryIdentity(root); assert.ok(identity);
    store.setTaskWorkspaceIdentity(project.id, task.id, identity, { engine: 'native', privacy: 'local-only' });
    const proposal = store.createPatchProposal(project.id, task.id, 'model.ts', original, 'export const value: number = "wrong";\n', new Date(Date.now() + 300_000).toISOString());
    const url = `/v1/projects/${project.id}/patch-proposals/${proposal.id}/verify`;
    assert.equal((await app.request(url, { method: 'POST' })).status, 401);
    assert.equal((await app.request(url + '?mode=unsafe', { method: 'POST', headers })).status, 400);
    assert.equal((await app.request(url, { method: 'POST', headers, body: 'override' })).status, 400);
    const response = await app.request(url, { method: 'POST', headers });
    assert.equal(response.status, 200, await response.clone().text());
    const result = await response.json() as { introducedErrors: number; buildSucceeded: boolean; diagnostics: Array<{ code: number }>; sourceFingerprint: string };
    assert.equal(result.introducedErrors, 1); assert.equal(result.buildSucceeded, false);
    assert.equal(result.diagnostics[0]?.code, 2322); assert.match(result.sourceFingerprint, /^[a-f0-9]{64}$/u);
    assert.equal(JSON.stringify(result).includes('wrong'), false);
    assert.equal(store.getPatchProposal(project.id, proposal.id)?.state, 'pending');
    assert.equal(readFileSync(join(root, 'model.ts'), 'utf8'), original);
    writeFileSync(join(root, 'model.ts'), 'export const value = 2;');
    assert.equal((await app.request(url, { method: 'POST', headers })).status, 409);
    const other = store.createProject('Other');
    assert.equal((await app.request(`/v1/projects/${other.id}/patch-proposals/${proposal.id}/verify`, { method: 'POST', headers })).status, 404);
  } finally { app.dispose(); store.close(); rmSync(root, { recursive: true, force: true }); }
});

test('verification rejects expired, corrupted and cancelled proposals before producing evidence', { skip: !addon }, async () => {
  const root = mkdtempSync(join(tmpdir(), 'echa-proposal-verify-invalid-'));
  const original = 'export const value = 1;'; writeFileSync(join(root, 'model.ts'), original);
  try {
    const identity = await captureWorkspaceDirectoryIdentity(root); assert.ok(identity);
    const capability = addon!.openWorkspaceRoot(identity.path, identity.device, identity.inode);
    const proposal = { id: 'test', path: 'model.ts', operation: 'replace' as const, oldContent: original, newContent: 'export const value = 2;',
      originalSha256: hash(original), updatedSha256: hash('export const value = 2;'), state: 'pending', expiresAt: new Date(Date.now() + 60_000).toISOString() };
    try {
      const signal = new AbortController().signal;
      await assert.rejects(verifyWorkspaceProposal(identity, capability, addon!, { ...proposal, state: 'approved' }, signal), /EXPIRED_OR_CLOSED/u);
      await assert.rejects(verifyWorkspaceProposal(identity, capability, addon!, { ...proposal, updatedSha256: '0'.repeat(64) }, signal), /INVALID_PATCH_PROPOSAL/u);
      const abort = new AbortController(); abort.abort(new Error('cancelled'));
      await assert.rejects(verifyWorkspaceProposal(identity, capability, addon!, proposal, abort.signal), /cancelled/u);
      const valid = await verifyWorkspaceProposal(identity, capability, addon!, proposal, signal);
      assert.equal(valid.introducedErrors, 0); assert.equal(valid.buildSucceeded, true);
    } finally { capability.close?.(); }
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('proposal verification checks JavaScript JSDoc in the overlay', { skip: !addon }, async () => {
  const root = mkdtempSync(join(tmpdir(), 'echa-proposal-verify-js-'));
  const original = '/** @type {number} */\nexport const value = 1;';
  const changed = '/** @type {number} */\nexport const value = "wrong";';
  writeFileSync(join(root, 'model.js'), original);
  try {
    const identity = await captureWorkspaceDirectoryIdentity(root); assert.ok(identity);
    const capability = addon!.openWorkspaceRoot(identity.path, identity.device, identity.inode);
    try {
      const result = await verifyWorkspaceProposal(identity, capability, addon!, { id: 'js', path: 'model.js', operation: 'replace',
        oldContent: original, newContent: changed, originalSha256: hash(original), updatedSha256: hash(changed), state: 'pending',
        expiresAt: new Date(Date.now() + 60_000).toISOString() }, new AbortController().signal);
      assert.equal(result.introducedErrors, 1); assert.equal(result.diagnostics[0]?.code, 2322);
      assert.equal(readFileSync(join(root, 'model.js'), 'utf8'), original);
    } finally { capability.close?.(); }
  } finally { rmSync(root, { recursive: true, force: true }); }
});
