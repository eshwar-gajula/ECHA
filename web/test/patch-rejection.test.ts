import assert from 'node:assert/strict';
import test from 'node:test';
import { createApi } from '../src/api';
import { activityEventDescription, activityEventLabel } from '../src/ui/activity-events';

test('patch rejection uses an authenticated project-scoped request and describes the durable event', async () => {
  const original = globalThis.fetch;
  try {
    globalThis.fetch = (async (input, init) => {
      assert.equal(String(input), '/v1/projects/project%20%2F1/patch-proposals/proposal%20%2F2/reject');
      assert.equal(init?.method, 'POST');
      assert.equal(new Headers(init?.headers).get('authorization'), 'Bearer fixture');
      return Response.json({ id: 'proposal /2', state: 'rejected' });
    }) as typeof fetch;
    assert.deepEqual(await createApi('fixture').rejectPatchProposal('project /1', 'proposal /2'), { id: 'proposal /2', state: 'rejected' });
    const event = { id: 'event', sequence: 1, type: 'patch.rejected', createdAt: '2026-12-20T00:00:00Z', payload: {} };
    assert.equal(activityEventLabel(event.type, event.payload), 'Change proposal rejected');
    assert.match(activityEventDescription(event, []) ?? '', /without modifying files/u);
  } finally { globalThis.fetch = original; }
});
