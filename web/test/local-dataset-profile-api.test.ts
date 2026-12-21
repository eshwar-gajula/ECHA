import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { profileLocalDataset } from '../../src/local-dataset-profile.js';
import { ApiError, createApi } from '../src/api.js';

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });
const errorCode = (status: number, code: string) => (error: unknown) =>
  error instanceof ApiError && error.status === status && error.code === code;
const encode = (text: string) => new TextEncoder().encode(text);

test('dataset profiling sends the original file with project scope, auth and cancellation', async () => {
  const controller = new AbortController();
  const client = createApi('fixture-token');
  for (const [format, text, contentType] of [
    ['csv', 'Name,Amount,Flag\nAlice,2,true\nBob,4,=SUM(A1)\n', 'text/csv'],
    ['tsv', 'Name\tAmount\nAlice\t3\nBob\t\n', 'text/tab-separated-values']
  ] as const) {
    const bytes = encode(text);
    const expected = await profileLocalDataset(bytes, format, controller.signal);
    const file = new Blob([bytes], { type: contentType });
    let calls = 0;
    globalThis.fetch = (async (path, init) => {
      calls++;
      assert.equal(String(path), `/v1/projects/project%20%2F%20one/datasets/profile?format=${format}`);
      assert.equal(init?.method, 'POST');
      const headers = new Headers(init?.headers);
      assert.equal(headers.get('authorization'), 'Bearer fixture-token');
      assert.equal(headers.get('content-type'), contentType);
      assert.equal(init?.body, file);
      assert.equal(init?.signal, controller.signal);
      assert.equal(init?.cache, 'no-store');
      return Response.json({ profile: expected });
    }) as typeof fetch;
    assert.deepEqual(await client.profileLocalDataset('project / one', file, format, controller.signal), expected);
    assert.equal(calls, 1);
  }
});

test('dataset profiling accepts a header-only backend profile and rejects inconsistent responses', async () => {
  const client = createApi('fixture-token');
  const file = new Blob(['Name\n']);
  const empty = await profileLocalDataset(encode('Name\n'), 'csv', new AbortController().signal);
  globalThis.fetch = (async () => Response.json({ profile: empty })) as typeof fetch;
  assert.deepEqual(await client.profileLocalDataset('project', file, 'csv'), empty);
  const column = { index: 0, name: 'Amount', type: 'number', present: 2, missing: 0, formulaLike: 0,
    numeric: { count: 2, min: 1, max: 3, mean: 2 } };
  const valid = { format: 'csv', rows: 2, columns: [column] };
  const invalid: unknown[] = [
    null, {}, { ...valid, format: 'tsv' }, { ...valid, rows: -1 }, { ...valid, rows: 20_001 },
    { ...valid, columns: [] }, { ...valid, columns: Array(101).fill(column) },
    ...[
      { index: 1 }, { name: ' ' }, { name: 'x'.repeat(121) }, { type: 'unknown' },
      { present: -1 }, { missing: 1 }, { formulaLike: 3 }, { numeric: null },
      { numeric: { count: 3, min: 1, max: 3, mean: 2 } },
      { numeric: { count: 2, min: 4, max: 3, mean: 2 } },
      { numeric: { count: 2, min: 1, max: 3, mean: 1e101 } }
    ].map(change => ({ ...valid, columns: [{ ...column, ...change }] }))
  ];
  for (const body of invalid) {
    globalThis.fetch = (async () => Response.json({ profile: body })) as typeof fetch;
    await assert.rejects(client.profileLocalDataset('project', file, 'csv'), errorCode(502, 'DATASET_RESPONSE_INVALID'));
  }
  globalThis.fetch = (async () => new Response('invalid JSON')) as typeof fetch;
  await assert.rejects(client.profileLocalDataset('project', file, 'csv'), errorCode(502, 'DATASET_RESPONSE_INVALID'));
});

test('dataset profiling rejects invalid uploads before fetching and preserves server errors and aborts', async () => {
  const client = createApi('fixture-token');
  let calls = 0;
  globalThis.fetch = (async () => { calls++; return Response.json({}); }) as typeof fetch;
  await assert.rejects(client.profileLocalDataset('project', new Blob([]), 'csv'), errorCode(400, 'DATASET_INPUT_INVALID'));
  await assert.rejects(client.profileLocalDataset('project', new Blob([new Uint8Array(2 * 1024 * 1024 + 1)]), 'csv'), errorCode(400, 'DATASET_INPUT_INVALID'));
  await assert.rejects(client.profileLocalDataset('project', new Blob(['x']), 'invalid' as 'csv'), errorCode(400, 'DATASET_INPUT_INVALID'));
  assert.equal(calls, 0);
  globalThis.fetch = (async () => Response.json({ error: 'DATASET_ROW_WIDTH_MISMATCH' }, { status: 400 })) as typeof fetch;
  await assert.rejects(client.profileLocalDataset('project', new Blob(['a,b\n1']), 'csv'), errorCode(400, 'DATASET_ROW_WIDTH_MISMATCH'));
  globalThis.fetch = (async () => new Response('unavailable', { status: 503 })) as typeof fetch;
  await assert.rejects(client.profileLocalDataset('project', new Blob(['a']), 'csv'), errorCode(503, 'HTTP_503'));
  const controller = new AbortController();
  controller.abort();
  globalThis.fetch = (async (_path, init) => { init?.signal?.throwIfAborted(); throw new Error('Expected abort'); }) as typeof fetch;
  await assert.rejects(client.profileLocalDataset('project', new Blob(['a']), 'csv', controller.signal),
    error => error instanceof Error && error.name === 'AbortError');
});
