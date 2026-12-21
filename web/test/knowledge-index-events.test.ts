import assert from 'node:assert/strict';
import test from 'node:test';
import { knowledgeIndexChanged, knowledgeRefreshChanged } from '../src/ui/knowledge-index-events';

test('only index mutations invalidate displayed knowledge versions', () => {
  for (const event of ['knowledge.synced', 'knowledge.cleared']) assert.equal(knowledgeIndexChanged(event), true);
  for (const event of ['knowledge.other', 'knowledge.synced.extra', 'project.updated', '', 'Knowledge.synced']) {
    assert.equal(knowledgeIndexChanged(event), false);
  }
});

test('refresh status follows index mutations and exact refresh lifecycle events', () => {
  for (const event of ['knowledge.synced', 'knowledge.cleared', 'knowledge.refresh-enabled', 'knowledge.refresh-disabled',
    'knowledge.refresh-root-revoked', 'knowledge.refresh-retrying', 'knowledge.refresh-recovered', 'knowledge.refresh-ready']) {
    assert.equal(knowledgeRefreshChanged(event), true, event);
  }
  for (const event of ['knowledge.other', 'knowledge.refresh-ready.extra', 'project.updated', '', 'Knowledge.refresh-ready']) {
    assert.equal(knowledgeRefreshChanged(event), false, event);
  }
  assert.equal(knowledgeIndexChanged('knowledge.refresh-ready'), false, 'scan status alone must not discard search results');
});
