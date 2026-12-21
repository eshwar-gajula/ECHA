import assert from 'node:assert/strict';
import test from 'node:test';
import { initialArtifactChartDraft, validateArtifactChart } from '../src/ui/artifact-chart-validation.js';

const valid = { type: 'bar' as const, title: ' Revenue ', labels: [' Jan ', 'Feb'],
  series: [{ name: ' Sales ', values: ['-5.5', '12'] }] };

test('chart validation normalizes user data and rejects incomplete defaults', () => {
  assert.equal(validateArtifactChart(initialArtifactChartDraft()).input, null);
  assert.deepEqual(validateArtifactChart(valid).input, {
    type: 'bar', title: 'Revenue', labels: ['Jan', 'Feb'], series: [{ name: 'Sales', values: [-5.5, 12] }]
  });
  assert.ok(validateArtifactChart({ ...valid, type: 'line' }).input);
});

test('chart validation enforces renderer bounds and matching series lengths', () => {
  for (const draft of [
    { ...valid, title: 'a'.repeat(81) }, { ...valid, title: 'bad\u0000title' },
    { ...valid, labels: Array(25).fill('label') }, { ...valid, labels: [''] },
    { ...valid, series: Array(5).fill(valid.series[0]) }, { ...valid, series: [] },
    { ...valid, series: [{ name: '', values: ['1', '2'] }] },
    { ...valid, series: [{ name: 'S', values: ['1'] }] },
    ...['', 'Infinity', 'NaN', '1000000001', '-1000000001', '0x10'].map(value =>
      ({ ...valid, series: [{ name: 'S', values: [value, '2'] }] }))
  ]) assert.equal(validateArtifactChart(draft).input, null);
  assert.ok(validateArtifactChart({ ...valid, series: [{ name: 'S', values: ['-1000000000', '1e9'] }] }).input);
});
