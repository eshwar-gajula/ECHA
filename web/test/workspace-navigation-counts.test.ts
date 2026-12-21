import assert from 'node:assert/strict';
import { test } from 'node:test';
import { inboxAttentionCount, inboxAttentionLabel, navigationCountLabel } from '../src/ui/workspace-navigation-counts.js';
import type { ActivityInboxItem } from '../src/ui/activity-center.js';

test('sidebar counts unresolved decisions and open questions only', () => {
  const item = (kind: string, state: string): ActivityInboxItem => ({ id: kind + state, kind, state, title: 'Item', createdAt: '' });
  assert.equal(inboxAttentionCount([item('task-review', 'pending'), item('agent-question', 'open'),
    item('agent-question', 'answered'), item('verified-report', 'completed'), item('agent-question', 'dismissed')]), 2);
  assert.equal(inboxAttentionCount([]), 0);
});

test('sidebar count labels cap large values', () => {
  assert.equal(navigationCountLabel(99), '99');
  assert.equal(navigationCountLabel(100), '99+');
  assert.equal(inboxAttentionLabel(1), '1 item needs attention');
  assert.equal(inboxAttentionLabel(2), '2 items need attention');
});
