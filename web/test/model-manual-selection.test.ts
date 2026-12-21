import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import { createApi } from '../src/api';
import { projectModelPreferenceQueryOptions } from '../src/project-model-preference';
import { ProjectModelPreferenceControl } from '../src/ui/project-model-preference-control';

test('manual model selection exposes a return to project routing without changing saved preferences', () => {
  const cache = new QueryClient(), client = createApi('fixture');
  const options = projectModelPreferenceQueryOptions(client, 'project');
  cache.setQueryData(options.queryKey, { route: null, revision: 0, updatedAt: null });
  function Fixture({ manual }: { manual: boolean }) {
    const query = useQuery(options);
    return createElement(ProjectModelPreferenceControl, { client, projectId: 'project', privacy: 'local-only', query,
      selectedModel: { providerId: 'ollama', id: 'local', kind: 'local' }, savedModelAvailable: false,
      manualSelection: manual, onClearManualSelection() {} });
  }
  const render = (manual: boolean) => renderToStaticMarkup(createElement(QueryClientProvider, { client: cache, children: createElement(Fixture, { manual }) }));
  assert.match(render(true), /This session is using a manual model selection/u);
  assert.match(render(true), /Return to project routing/u);
  assert.doesNotMatch(render(false), /Return to project routing/u);
  assert.deepEqual(cache.getQueryData(options.queryKey), { route: null, revision: 0, updatedAt: null });
});
