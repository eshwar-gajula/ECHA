import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { InferenceAdmissionStatus } from '../src/ui/inference-admission-status';

test('queue monitoring starts off and explains its scope without a connected client', () => {
  const cache = new QueryClient();
  try {
    const html = renderToStaticMarkup(createElement(QueryClientProvider, { client: cache,
      children: createElement(InferenceAdmissionStatus, { client: null }) }));
    assert.match(html, /Inference queue/u);
    assert.match(html, /aria-pressed="false"/u);
    assert.match(html, /disabled=""/u);
    assert.doesNotMatch(html, /Current inference admission counts/u);
    assert.equal(cache.getQueryCache().getAll().length, 1);
    assert.equal(cache.getQueryData(['system', 'inference-admission']), undefined);
  } finally { cache.clear(); }
});
