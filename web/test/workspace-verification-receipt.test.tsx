import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createApi, type WorkspaceVerificationReceipt } from '../src/api';
import { isWorkspaceVerificationFreshness, isWorkspaceVerificationReceipt, WorkspaceVerificationReceiptPanel } from '../src/ui/workspace-verification-receipt';

const receipt: WorkspaceVerificationReceipt = {
  schemaVersion: 1, taskId: 'task-one', completedRevision: 7,
  attestation: { version: 1, sourceSha256: 'a'.repeat(64), testSnapshotSha256: 'b'.repeat(64),
    reviewSha256: 'c'.repeat(64), claimsSha256: 'd'.repeat(64),
    evidenceIds: ['12345678-1234-4234-8234-123456789abc', '12345678-1234-4234-9234-123456789abc'] }
};

test('current input observations are bound to the selected task revision and known states', () => {
  const observation = { schemaVersion: 1, taskId: 'task-one', completedRevision: 7, observedAt: new Date().toISOString(), source: 'matches', tests: 'changed' };
  assert.equal(isWorkspaceVerificationFreshness(observation, 'task-one', 7), true);
  for (const invalid of [{ ...observation, taskId: 'other' }, { ...observation, completedRevision: 8 },
    { ...observation, source: 'verified' }, { ...observation, observedAt: 'invalid' }, null]) {
    assert.equal(isWorkspaceVerificationFreshness(invalid, 'task-one', 7), false);
  }
});

test('workspace receipt validation binds task and completed revision and rejects malformed fingerprints', () => {
  assert.equal(isWorkspaceVerificationReceipt(receipt, 'task-one', 7), true);
  assert.equal(isWorkspaceVerificationReceipt(receipt, 'task-two', 7), false);
  assert.equal(isWorkspaceVerificationReceipt(receipt, 'task-one', 8), false);
  assert.equal(isWorkspaceVerificationReceipt({ ...receipt, attestation: { ...receipt.attestation, sourceSha256: 'bad' } }, 'task-one', 7), false);
  assert.equal(isWorkspaceVerificationReceipt({ ...receipt, attestation: { ...receipt.attestation, evidenceIds: ['bad'] } }, 'task-one', 7), false);
  assert.equal(isWorkspaceVerificationReceipt({ ...receipt, attestation: { ...receipt.attestation, evidenceIds: [] } }, 'task-one', 7), true);
  assert.equal(isWorkspaceVerificationReceipt(null, 'task-one', 7), false);
});

test('receipt panel explains historical scope and does not fetch during render', () => {
  const html = renderToStaticMarkup(createElement(WorkspaceVerificationReceiptPanel, {
    client: {} as ReturnType<typeof createApi>, projectId: 'project-one', taskId: 'task-one', revision: 7
  }));
  assert.match(html, /aria-label="Workspace verification receipt"/u);
  assert.match(html, /historical review/u);
  assert.match(html, /Load receipt/u);
  assert.doesNotMatch(html, /a{64}/u);
});

test('receipt request encodes both scopes, passes cancellation and uses authenticated transport', async () => {
  const originalFetch = globalThis.fetch;
  const credential = randomBytes(32).toString('hex');
  const controller = new AbortController();
  let request: { path: string; signal: AbortSignal | null | undefined; auth: string | null } | undefined;
  globalThis.fetch = (async (path, init) => {
    request = { path: String(path), signal: init?.signal, auth: new Headers(init?.headers).get('authorization') };
    return Response.json(receipt);
  }) as typeof fetch;
  try {
    assert.deepEqual(await createApi(credential).workspaceVerificationReceipt('project / one', 'task / one', controller.signal), receipt);
    assert.deepEqual(request, { path: '/v1/projects/project%20%2F%20one/tasks/task%20%2F%20one/workspace-verification-receipt',
      signal: controller.signal, auth: `Bearer ${credential}` });
  } finally { globalThis.fetch = originalFetch; }
});
