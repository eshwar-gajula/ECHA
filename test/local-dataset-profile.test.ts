import assert from 'node:assert/strict';
import test from 'node:test';
import { profileLocalDataset } from '../src/local-dataset-profile.js';

const signal = () => new AbortController().signal;

test('profiles quoted CSV cells, numbers, booleans, dates and inert formula text', async () => {
  const csv = 'name,amount,enabled,date,note\r\n"North, east",2,true,2024-02-29,"line 1\nline ""2"""\r\nWest,4,false,2024-03-01,=SUM(A1)\r\nSouth,,true,2024-02-30,  @example\r\n';
  const result = await profileLocalDataset(Buffer.from(csv), 'csv', signal());
  assert.equal(result.rows, 3);
  assert.deepEqual(result.columns.map(c => c.type), ['text', 'number', 'boolean', 'mixed', 'text']);
  assert.deepEqual(result.columns[1], { index: 1, name: 'amount', type: 'number', present: 2, missing: 1, formulaLike: 0,
    numeric: { count: 2, min: 2, max: 4, mean: 3 } });
  assert.equal(result.columns[4]?.formulaLike, 2);
  assert.doesNotMatch(JSON.stringify(result), /SUM\(A1\)|example|line 1/u);
});

test('profiles TSV with quoted tabs and treats negative numbers as numeric', async () => {
  const result = await profileLocalDataset(Buffer.from('\ufeffitem\tvalue\n"two\twords"\t-2\nplain\t1e2\n'), 'tsv', signal());
  assert.equal(result.columns[1]?.formulaLike, 0);
  assert.deepEqual(result.columns[1]?.numeric, { count: 2, min: -2, max: 100, mean: 49 });
});

test('rejects malformed, non-UTF8, oversized, ragged and cancelled datasets', async () => {
  for (const bytes of [Buffer.from('a,b\n"unterminated'), Buffer.from('a,b\n"bad"x,1'), Buffer.from('a\n\0'),
    Buffer.from([0xff, 0xfe]), Buffer.alloc(2 * 1024 * 1024 + 1)]) {
    await assert.rejects(profileLocalDataset(bytes, 'csv', signal()), /DATASET_INPUT_INVALID/u);
  }
  await assert.rejects(profileLocalDataset(Buffer.from('a,b\n1'), 'csv', signal()), /DATASET_ROW_WIDTH_MISMATCH/u);
  await assert.rejects(profileLocalDataset(Buffer.from(Array(102).fill('a').join(',')), 'csv', signal()), /DATASET_LIMIT_EXCEEDED/u);
  const controller = new AbortController(); controller.abort(new Error('cancelled'));
  await assert.rejects(profileLocalDataset(Buffer.from('a\n1'), 'csv', controller.signal), /cancelled/u);
});
