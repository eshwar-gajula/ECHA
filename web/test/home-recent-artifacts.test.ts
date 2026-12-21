import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { HomeRecentArtifacts, recentProjectArtifacts } from '../src/ui/home-recent-artifacts';

const makeArtifact = (id: string, projectId: string, day: number) => ({
  id, projectId, name: `Report ${id}`, version: 2, updatedAt: `2026-12-${day}T00:00:00Z`
});

test('recent Home artifacts are bounded, ordered, deduplicated and project scoped', () => {
  const records = [makeArtifact('1', 'p1', 10), makeArtifact('2', 'p1', 12), makeArtifact('3', 'p1', 11),
    makeArtifact('4', 'p1', 9), makeArtifact('2', 'p1', 12), makeArtifact('other', 'p2', 20)];
  assert.deepEqual(recentProjectArtifacts(records, 'p1').map(item => item.id), ['2', '3', '1']);
  assert.deepEqual(recentProjectArtifacts(records, null), []);
  const html = renderToStaticMarkup(createElement(HomeRecentArtifacts, { projectId: 'p1', artifacts: records,
    loading: false, error: false, onRetry() {}, onOpen() {}, onOpenAll() {} }));
  assert.match(html, /Open artifact: Report 2/u);
  assert.doesNotMatch(html, /Report other|Report 4/u);
});

test('Home artifact loading and retry states are explicit', () => {
  const props = { projectId: 'p1', artifacts: [], onRetry() {}, onOpen() {}, onOpenAll() {} };
  assert.match(renderToStaticMarkup(createElement(HomeRecentArtifacts, { ...props, loading: true, error: false })), /role="status"/u);
  assert.match(renderToStaticMarkup(createElement(HomeRecentArtifacts, { ...props, loading: false, error: true })), /Retry artifacts/u);
  assert.match(renderToStaticMarkup(createElement(HomeRecentArtifacts, { ...props, loading: false, error: false })), /Saved project artifacts will appear/u);
});
