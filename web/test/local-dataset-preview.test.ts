import assert from 'node:assert/strict';
import test from 'node:test';
import { previewDelimitedDataset, readDatasetPreview } from '../src/ui/local-dataset-preview';
import { MAX_DATASET_BYTES } from '../src/ui/local-dataset-profile-validation';

test('local preview handles quoted delimiters, escaped quotes, CRLF and multiline fields', () => {
  const sample = previewDelimitedDataset('name,value\r\n"A, B","line 1\r\nline ""2"""\r\n', 'csv');
  assert.deepEqual(sample, { headers: ['name', 'value'], rows: [['A, B', 'line 1  line "2"']], limitedColumns: false, moreRows: false });
  assert.deepEqual(previewDelimitedDataset('name\tvalue\nX\t=1+1', 'tsv').rows, [['X', '=1+1']]);
});

test('preview bounds rows, columns and displayed cell text', () => {
  const header = Array.from({ length: 13 }, (_, i) => `c${i}`).join(',');
  const row = Array(13).fill('x'.repeat(150)).join(',');
  const sample = previewDelimitedDataset([header, ...Array(7).fill(row)].join('\n'), 'csv');
  assert.equal(sample.headers.length, 12); assert.equal(sample.rows.length, 5);
  assert.equal(sample.rows[0]![0]!.length, 121);
  assert.equal(sample.limitedColumns, true); assert.equal(sample.moreRows, true);
});

test('preview rejects malformed samples, invalid UTF-8, mismatched type and oversized files', async () => {
  for (const text of ['a,b\n"unfinished,b', 'a,b\nx', 'a,b\n"x"z,b', 'a\0\nx', '']) {
    assert.throws(() => previewDelimitedDataset(text, 'csv'));
  }
  await assert.rejects(readDatasetPreview(new File([new Uint8Array([0xff])], 'bad.csv'), 'csv'));
  await assert.rejects(readDatasetPreview(new File(['a'], 'bad.tsv'), 'csv'));
  await assert.rejects(readDatasetPreview(new File([new Uint8Array(MAX_DATASET_BYTES + 1)], 'big.csv'), 'csv'));
  const valid = await readDatasetPreview(new File(['a,b\n1,2'], 'ok.csv'), 'csv');
  assert.deepEqual(valid.rows, [['1', '2']]);
});
