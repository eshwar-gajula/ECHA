import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { KnowledgeSearchFeedback } from '../src/ui/knowledge-search-feedback';

test('knowledge search feedback distinguishes drafts, pending requests and completed results', () => {
  const render = (state: 'idle' | 'searching' | 'complete' | 'failed', count: number) =>
    renderToStaticMarkup(createElement(KnowledgeSearchFeedback, { state, count }));
  assert.equal(render('idle', 0), '');
  assert.equal(render('failed', 0), '');
  assert.match(render('searching', 0), /role="status".*Searching indexed files/u);
  assert.match(render('complete', 0), /No current matches/u);
  assert.match(render('complete', 1), /1 matching file found/u);
  assert.match(render('complete', 2), /2 matching files found/u);
});
