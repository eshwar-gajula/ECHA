import assert from 'node:assert/strict';
import test from 'node:test';
import { knowledgeIndexChanged } from '../src/ui/knowledge-index-events';

test('only index mutations invalidate displayed knowledge versions', () => {
  for (const event of ['knowledge.synced', 'knowledge.cleared']) assert.equal(knowledgeIndexChanged(event), true);
  for (const event of ['knowledge.other', 'knowledge.synced.extra', 'project.updated', '', 'Knowledge.synced']) {
    assert.equal(knowledgeIndexChanged(event), false);
  }
});
