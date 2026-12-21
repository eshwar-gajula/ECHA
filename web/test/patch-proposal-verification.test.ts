import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createApi, type WorkspaceProposalVerification } from '../src/api';
import { matchesPatchVerification, PatchProposalVerification } from '../src/ui/patch-proposal-verification';

const proposal = { id: 'proposal', originalSha256: 'a'.repeat(64), updatedSha256: 'b'.repeat(64) };
const result: WorkspaceProposalVerification = { proposalId: proposal.id, originalSha256: proposal.originalSha256,
  updatedSha256: proposal.updatedSha256, sourceFingerprint: 'c'.repeat(64), filesChecked: 2, baselineErrors: 0,
  resultingErrors: 1, introducedErrors: 1, buildSucceeded: false, diagnostics: [{ path: 'model.ts', line: 1, column: 4, code: 2322 }],
  mode: 'bounded-typescript-overlay' };

test('verification response must match the exact reviewed proposal and valid diagnostic shape', () => {
  assert.equal(matchesPatchVerification(result, proposal), true);
  for (const change of [{ proposalId: 'other' }, { updatedSha256: 'd'.repeat(64) }, { sourceFingerprint: '' },
    { introducedErrors: -1 }, { diagnostics: [{ path: 'x', line: 0, column: 1, code: 1 }] }]) {
    assert.equal(matchesPatchVerification({ ...result, ...change }, proposal), false);
  }
  const html = renderToStaticMarkup(createElement(PatchProposalVerification, { client: createApi('fixture'), projectId: 'project', proposal }));
  assert.match(html, /aria-label="Proposal verification"/u);
  assert.match(html, /Verify proposed change/u);
});

test('verification uses the authenticated scoped route and forwards cancellation', async () => {
  const original = globalThis.fetch, controller = new AbortController();
  try {
    globalThis.fetch = (async (input, init) => {
      assert.equal(String(input), '/v1/projects/project%20%2F1/patch-proposals/proposal%20%2F2/verify');
      assert.equal(init?.method, 'POST'); assert.equal(init?.signal, controller.signal);
      assert.equal(new Headers(init?.headers).get('authorization'), 'Bearer fixture');
      return Response.json(result);
    }) as typeof fetch;
    assert.deepEqual(await createApi('fixture').verifyPatchProposal('project /1', 'proposal /2', controller.signal), result);
  } finally { globalThis.fetch = original; }
});
