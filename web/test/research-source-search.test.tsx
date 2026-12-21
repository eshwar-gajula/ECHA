import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { filterResearchSources, ResearchSourceSearch } from '../src/ui/research-source-search';

const sources = [
  { title: 'Node reference', url: 'https://nodejs.org/docs', sha256: 'a'.repeat(64) },
  { title: 'Browser guide', url: 'https://example.org/guide', sha256: 'b'.repeat(64) }
];

test('saved source filtering matches title, URL and hash while preserving input', () => {
  assert.deepEqual(filterResearchSources(sources, ' NODE '), [sources[0]]);
  assert.deepEqual(filterResearchSources(sources, 'example.org'), [sources[1]]);
  assert.deepEqual(filterResearchSources(sources, 'bbb'), [sources[1]]);
  assert.deepEqual(filterResearchSources(sources, 'missing'), []);
  assert.deepEqual(filterResearchSources(sources, '  '), sources);
  assert.equal(sources.length, 2);
});

test('source search announces results and offers a labelled clear action', () => {
  const html = renderToStaticMarkup(createElement(ResearchSourceSearch, { value: 'node', count: 1, total: 2, onChange: () => {} }));
  assert.match(html, /for="research-source-search"/u);
  assert.match(html, /type="search"/u);
  assert.match(html, /role="status"/u);
  assert.match(html, /Showing 1 of 2 saved sources/u);
  assert.match(html, /Clear source search/u);
});
