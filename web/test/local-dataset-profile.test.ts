import assert from 'node:assert/strict';
import test from 'node:test';
import { datasetFileFormat, isLocalDatasetProfile, MAX_DATASET_BYTES } from '../src/ui/local-dataset-profile-validation.js';

test('dataset file selection bounds size and checks extension against declared media type', () => {
  const file = (name: string, size: number, type: string) => ({ name, size, type });
  assert.equal(datasetFileFormat(file('Sales.CSV', MAX_DATASET_BYTES, 'text/csv; charset=utf-8')), 'csv');
  assert.equal(datasetFileFormat(file('data.tsv', 1, 'text/tab-separated-values')), 'tsv');
  assert.equal(datasetFileFormat(file('data.tsv', 10, '')), 'tsv');
  assert.equal(datasetFileFormat(file('data.csv', 10, 'application/vnd.ms-excel')), 'csv');
  for (const candidate of [
    file('data.csv', 0, 'text/csv'), file('data.csv', MAX_DATASET_BYTES + 1, 'text/csv'),
    file('data.csv', NaN, 'text/csv'), file('data.csv', 1, 'text/tab-separated-values'),
    file('data.tsv', 1, 'text/csv'), file('data.csv.exe', 1, 'text/csv'),
    file('data.xlsx', 1, 'application/vnd.ms-excel'), file('data.csv', 1, 'application/javascript')
  ]) assert.equal(datasetFileFormat(candidate), null);
});

test('profile validation accepts bounded typed and mixed column summaries', () => {
  const profile = { format: 'csv', rows: 3, columns: [
    { index: 0, name: 'Amount', type: 'number', present: 2, missing: 1, formulaLike: 0,
      numeric: { count: 2, min: 1, max: 3, mean: 2 } },
    { index: 1, name: 'Notes', type: 'mixed', present: 3, missing: 0, formulaLike: 1,
      numeric: { count: 1, min: -1, max: -1, mean: -1 } },
    { index: 2, name: 'Empty', type: 'empty', present: 0, missing: 3, formulaLike: 0 }
  ] };
  assert.equal(isLocalDatasetProfile(profile, 'csv'), true);
  assert.equal(isLocalDatasetProfile(profile, 'tsv'), false);
  assert.equal(isLocalDatasetProfile({ format: 'tsv', rows: 0, columns: [
    { index: 0, name: 'Header', type: 'empty', present: 0, missing: 0, formulaLike: 0 }
  ] }, 'tsv'), true);
});

test('profile validation rejects malformed, oversized or inconsistent service responses', () => {
  const column = { index: 0, name: 'Value', type: 'number', present: 2, missing: 0, formulaLike: 0,
    numeric: { count: 2, min: 1, max: 2, mean: 1.5 } };
  const profile = { format: 'csv', rows: 2, columns: [column] };
  for (const patch of [
    { index: 1 }, { name: '\u0000bad' }, { name: 'x'.repeat(121) }, { type: 'unknown' },
    { present: 1 }, { missing: -1 }, { formulaLike: 3 }, { numeric: undefined },
    { numeric: { count: 1, min: 1, max: 2, mean: 1 } },
    { numeric: { count: 2, min: 2, max: 1, mean: 1 } },
    { numeric: { count: 2, min: 1, max: 2, mean: Infinity } }
  ]) assert.equal(isLocalDatasetProfile({ ...profile, columns: [{ ...column, ...patch }] }, 'csv'), false);
  for (const patch of [{ rows: 20_001 }, { rows: -1 }, { columns: [] }, { columns: Array(101).fill(column) }])
    assert.equal(isLocalDatasetProfile({ ...profile, ...patch }, 'csv'), false);
  assert.equal(isLocalDatasetProfile(null, 'csv'), false);
});
