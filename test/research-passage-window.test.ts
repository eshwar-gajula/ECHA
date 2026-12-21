import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { selectResearchPassageWindow } from '../src/research-passage-window.js';
import { researchPassageTerms } from '../src/research-passage-ranking.js';
import { RemoteResearchStore } from '../src/remote-research-store.js';
import { Store } from '../src/storage.js';

test('selects a complete bounded window around relevant lines, including adjacent qualifiers', () => {
  const lines = ['x'.repeat(4000), 'Measured only in staging.', 'Rate measured.', 'Latency measured.', 'Results are provisional.', 'y'.repeat(4000)];
  const result = selectResearchPassageWindow(lines, researchPassageTerms('rate latency'));
  assert.ok(result); assert.equal(result.score.coverage, 2);
  assert.deepEqual([result.startLine, result.endLine], [2, 5]);
  assert.ok(lines.slice(result.startLine - 1, result.endLine).join('\n').length <= 3000);
});

test('never cites truncated long lines or exceeds line and character budgets', () => {
  const terms = researchPassageTerms('latency');
  assert.equal(selectResearchPassageWindow(['latency ' + 'x'.repeat(3000)], terms), null);
  const lines = Array.from({ length: 100 }, (_, i) => i === 50 ? 'latency measured' : 'context '.repeat(20));
  const result = selectResearchPassageWindow(lines, terms, 500);
  assert.ok(result); assert.ok(result.startLine <= 51 && result.endLine >= 51);
  assert.ok(lines.slice(result.startLine - 1, result.endLine).join('\n').length <= 500);
  const small = selectResearchPassageWindow(Array.from({ length: 100 }, (_, i) => i === 50 ? 'latency' : ''), terms);
  assert.ok(small); assert.ok(small.endLine - small.startLine < 40);
  assert.equal(selectResearchPassageWindow(lines, terms, -1), null);
  const separated = selectResearchPassageWindow(['latency', 'x'.repeat(4000), 'rate'], researchPassageTerms('latency rate'));
  assert.ok(separated); assert.equal(separated.score.coverage, 1, 'a match beyond the barrier is not part of the cited window');
});

test('saved-source search returns original line bounds that can be read and cited without clipping', () => {
  const store = new Store(':memory:');
  try {
    const project = store.createProject('Research'), remote = new RemoteResearchStore(store);
    const policy = store.getProjectPrivacyPolicy(project.id)!;
    const cloud = store.setProjectPrivacyPolicy(project.id, policy.revision, 'cloud-assisted');
    const text = ['Intro '.repeat(600), 'Latency is measured in staging.', 'Results are provisional.', 'End '.repeat(900)].join('\n');
    const saved = remote.save(project.id, { url: 'https://docs.example.org/latency', title: 'Latency report', text,
      sha256: createHash('sha256').update(text).digest('hex'), fetchedAt: new Date().toISOString(), modifiedAt: null, publishedAt: null, excerpts: [] }, cloud.revision);
    const hit = remote.search(project.id, 'latency')[0];
    assert.ok(hit); assert.equal(hit.sourceId, saved.sourceId); assert.deepEqual([hit.startLine, hit.endLine], [2, 3]);
    assert.equal(remote.read(project.id, hit.sourceId, hit.sha256, hit.startLine, hit.endLine)?.content,
      'Latency is measured in staging.\nResults are provisional.');
  } finally { store.close(); }
});
