import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { MemoryItem } from '../src/api';
import { recoverMemoryCorrection } from '../src/ui/memory-correction-recovery';

const latest: MemoryItem = { id: 'memory', projectId: 'project', content: 'Latest content', source: 'manual', memoryType: 'note',
  confidence: 1, sourceMessageId: null, supersedesId: null, expiresAt: null, createdAt: '2026-12-19T00:00:00Z',
  updatedAt: '2026-12-19T00:00:00Z', correctedAt: null, revision: 4 };

test('keeping a conflicting draft uses the latest revision without discarding user text', () => {
  const recovered = recoverMemoryCorrection('My correction', latest, true);
  assert.equal(recovered.draft, 'My correction');
  assert.equal(recovered.base.revision, 4);
  assert.equal(recovered.reviewLatest, latest);
});

test('explicit discard loads latest content without retaining the previous draft', () => {
  const recovered = recoverMemoryCorrection('My correction', latest, false);
  assert.equal(recovered.draft, latest.content);
  assert.equal(recovered.reviewLatest, null);
});
