import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { createApi } from '../src/api';
import { EffectReview } from '../src/ui/task-effects';

const effect = { id: 'abcdef123456', toolId: 'browser.submitForm', state: 'uncertain' as const,
  disposition: 'not-observed' as const, deliveryState: 'uncertain' as const, deliveryAttempts: 1,
  createdAt: '2026-12-13T00:00:00Z', updatedAt: '2026-12-13T00:00:00Z' };

test('each uncertain effect has an identified, required finding form and recorded result', () => {
  const client = {} as ReturnType<typeof createApi>;
  const html = renderToStaticMarkup(createElement(QueryClientProvider, { client: new QueryClient() },
    createElement(EffectReview, { client, projectId: 'project', taskId: 'task', effect })));
  assert.match(html, /aria-label="Review browser.submitForm, effect abcdef123456"/u);
  assert.match(html, /Review finding for browser.submitForm \(abcdef12\)/u);
  assert.match(html, /name="disposition" required=""/u);
  assert.match(html, /Recorded finding: Effect not observed/u);
  for (const value of ['observed', 'not-observed', 'inconclusive']) assert.match(html, new RegExp(`value="${value}"`, 'u'));
});
