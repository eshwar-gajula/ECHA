import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ActivityCenter, type ActivityEvent } from '../src/ui/activity-center.js';

test('activity links only current project artifacts and never offers deleted or unknown records', () => {
  const id = '12345678-1234-1234-1234-123456789abc';
  const events: ActivityEvent[] = ['artifact.created', 'artifact.updated', 'artifact.deleted'].map((type, index) => ({
    id: `event-${index}`, sequence: index + 1, type, createdAt: '2026-12-01T00:00:00Z', payload: { id }
  }));
  const props = { view: 'activity' as const, events, tasks: [], inboxItems: [], artifacts: [{ id, name: 'Report' }] };
  const markup = renderToStaticMarkup(createElement(ActivityCenter, { ...props, onArtifactSelect() {} }));
  assert.equal((markup.match(/aria-label="Open artifact: Report"/gu) ?? []).length, 2);
  assert.doesNotMatch(renderToStaticMarkup(createElement(ActivityCenter, { ...props, artifacts: [], onArtifactSelect() {} })), /Open artifact:/u);
  assert.doesNotMatch(renderToStaticMarkup(createElement(ActivityCenter, props)), /Open artifact:/u);
});
