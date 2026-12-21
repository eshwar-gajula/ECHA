import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { afterEach, test } from 'node:test';
import { createApi, parseSelectedTestPaths } from '../src/api.js';

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

test('selected test paths accept exact relative paths and reject unsafe or ambiguous selections', () => {
  assert.deepEqual(parseSelectedTestPaths(' src/my test.test.ts\r\n\n test/a.spec.mjs '), {
    paths: ['src/my test.test.ts', 'test/a.spec.mjs'], error: null
  });
  const sixteen = Array.from({ length: 16 }, (_, index) => `test/${index}.test.cts`);
  assert.deepEqual(parseSelectedTestPaths(sixteen.join('\n')), { paths: sixteen, error: null });
  assert.deepEqual(parseSelectedTestPaths('src/view.test.tsx\nsrc/widget.spec.tsx'), {
    paths: ['src/view.test.tsx', 'src/widget.spec.tsx'], error: null
  });
  for (const input of ['', '../a.test.ts', '/a.test.ts', 'a//b.test.ts', './a.test.ts', 'a\\b.test.ts',
    'a.test.ts\na.test.ts', 'a.ts', '*.test.ts', 'a'.repeat(240) + '.test.ts',
    [...sixteen, 'extra.test.js'].join('\n')]) {
    const result = parseSelectedTestPaths(input);
    assert.ok(result.error, input);
    assert.deepEqual(result.paths, []);
  }
});

test('isolated test requests encode exact paths separately and preserve auth and cancellation', async () => {
  const requests: Array<{ url: URL; method: string | undefined; auth: string | null; cache: RequestCache | undefined; signal: AbortSignal | null | undefined }> = [];
  const result = { exitCode: 0, timedOut: false, files: 4, tests: 2, truncated: false, output: 'ok',
    durationMs: 12, scope: 'selected', selectedPaths: ['src/a b.test.ts', 'test/c.spec.mjs'],
    snapshotFingerprint: 'a'.repeat(64), sourceFingerprint: 'b'.repeat(64), complete: false };
  globalThis.fetch = (async (input, init) => {
    requests.push({ url: new URL(String(input), 'http://localhost'), method: init?.method,
      auth: new Headers(init?.headers).get('authorization'), cache: init?.cache, signal: init?.signal });
    return Response.json(result);
  }) as typeof fetch;
  const controller = new AbortController();
  const sessionValue = randomBytes(32).toString('hex');
  const client = createApi(sessionValue);
  assert.deepEqual(await client.testWorkspace('project / one', 'task / one', controller.signal, result.selectedPaths), result);
  await client.testWorkspace('project / one', 'task / one', controller.signal);
  assert.equal(requests.length, 2);
  for (const request of requests) {
    assert.equal(request.url.pathname, '/v1/projects/project%20%2F%20one/tasks/task%20%2F%20one/workspace/test');
    assert.equal(request.method, 'POST');
    assert.equal(request.auth, `Bearer ${sessionValue}`);
    assert.equal(request.cache, 'no-store');
    assert.equal(request.signal, controller.signal);
    assert.deepEqual(request.url.searchParams.getAll('environment'), ['container']);
  }
  assert.deepEqual(requests[0]?.url.searchParams.getAll('path'), result.selectedPaths);
  assert.deepEqual(requests[1]?.url.searchParams.getAll('path'), []);
});
