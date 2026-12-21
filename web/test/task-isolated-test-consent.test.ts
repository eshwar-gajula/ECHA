import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createApi } from '../src/api.js';
import { TaskIsolatedTestConsent } from '../src/ui/task-isolated-test-consent.js';

test('isolated tests require an explicit workspace and fresh consent', () => {
  let calls = 0;
  const onRun = () => { calls++; };
  const withoutRoot = renderToStaticMarkup(createElement(TaskIsolatedTestConsent, { taskId: 'task', disabled: false, onRun }));
  assert.match(withoutRoot, /Configure the workspace folder/u);
  assert.doesNotMatch(withoutRoot, /Run with isolated tests/u);
  const withRoot = renderToStaticMarkup(createElement(TaskIsolatedTestConsent, { taskId: 'task', workspaceRoot: 'C:/work', disabled: false, onRun }));
  assert.match(withRoot, /Network access is disabled/u);
  assert.match(withRoot, /type="checkbox"/u);
  assert.match(withRoot, /<button[^>]*disabled=""[^>]*>Run with isolated tests/u);
  assert.equal(calls, 0);
});

test('isolated tests authorization is sent only when explicitly enabled', async () => {
  const original = globalThis.fetch;
  const bodies: Array<Record<string, unknown>> = [];
  try {
    globalThis.fetch = async (_input, options) => {
      bodies.push(JSON.parse(String(options?.body)) as Record<string, unknown>);
      return new Response('{}', { status: 200 });
    };
    const client = createApi('fixture');
    await client.runNextTask('p', 'local-only', undefined, undefined, '/work', undefined, 'task', undefined,
      'native', undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, true);
    await client.runNextTask('p', 'local-only', undefined, undefined, '/work', undefined, 'task');
    assert.equal(bodies[0]?.isolatedTestsAuthorized, true);
    assert.equal(bodies[0]?.taskId, 'task'); assert.equal(bodies[0]?.workspaceRoot, '/work');
    assert.equal(bodies[1]?.isolatedTestsAuthorized, undefined);
  } finally { globalThis.fetch = original; }
});
