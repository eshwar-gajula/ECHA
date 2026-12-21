import assert from 'node:assert/strict';
import test from 'node:test';
import { memoryFtsExpression, rankMemoryCandidates } from '../src/memory-retrieval.js';
import { Store } from '../src/storage.js';

test('multi-term memory coverage precedes single-term repetition and respects project scope', () => {
  const store = new Store(':memory:');
  try {
    const project = store.createProject('A'), other = store.createProject('B');
    const repeated = store.createMemory(project.id, 'Latency latency latency latency latency latency.', 'manual');
    const complete = store.createMemory(project.id, 'Latency and reliability are measured together.', 'manual');
    store.createMemory(other.id, 'Latency reliability exact private evidence.', 'manual');
    const results = store.retrieveMemories(project.id, 'Compare latency reliability');
    assert.equal(results?.[0]?.id, complete.id);
    assert.ok(results?.some(item => item.id === repeated.id));
    assert.ok(results?.every(item => item.projectId === project.id));
    const corrected = store.correctMemory(project.id, complete.id, complete.revision, 'Only throughput is measured.');
    assert.ok(corrected);
    assert.deepEqual(store.retrieveMemories(project.id, 'latency reliability')?.map(item => item.id), [repeated.id]);
  } finally { store.close(); }
});

test('coverage follows Unicode accent folding and exact words, preserving single-term ordering', () => {
  const store = new Store(':memory:');
  try {
    const project = store.createProject('A'), base = store.createMemory(project.id, 'Base memory', 'manual');
    const items = [
      { ...base, id: 'substring', content: 'corporate café' },
      { ...base, id: 'complete', content: 'rate and cafe\u0301' },
      { ...base, id: 'partial', content: 'rate only' }
    ];
    assert.deepEqual(rankMemoryCandidates(items, 3, Date.now(), 'rate café').map(item => item.id), ['complete', 'substring', 'partial']);
    assert.deepEqual(rankMemoryCandidates(items, 3, Date.now(), 'rate').map(item => item.id), ['substring', 'complete', 'partial']);
    assert.equal(memoryFtsExpression('rate OR " café'), '"rate" OR "or" OR "café"');
  } finally { store.close(); }
});

test('FTS queries preserve whole Unicode tokens and skip truncated identifiers', () => {
  const store = new Store(':memory:');
  try {
    const project = store.createProject('Unicode');
    const café = store.createMemory(project.id, 'Café service is available.', 'manual');
    store.createMemory(project.id, 'Unrelated abcdefghijklmnopqrstuvwxyzabcdefghijklmn fragments.', 'manual');
    assert.equal(memoryFtsExpression('cafe\u0301'), '"café"');
    assert.equal(memoryFtsExpression('x'.repeat(41)), null);
    assert.equal(memoryFtsExpression(' '.repeat(1990) + 'unfinishedidentifier'), null);
    assert.deepEqual(store.retrieveMemories(project.id, 'cafe\u0301')?.map(item => item.id), [café.id]);
    assert.deepEqual(store.retrieveMemories(project.id, 'x'.repeat(41)), []);
  } finally { store.close(); }
});
