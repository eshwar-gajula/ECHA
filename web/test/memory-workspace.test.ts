import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { MemoryItem, MemoryType } from '../src/api.js';
import { filterSavedMemories, MemoryWorkspace } from '../src/ui/memory-workspace.js';

function memory(id: string, memoryType: MemoryType, expiresAt: string | null): MemoryItem {
  return { id, projectId: 'project', content: `Saved ${id}`, source: 'manual', memoryType, expiresAt,
    confidence: 1, sourceMessageId: null, supersedesId: null, revision: 1, correctedAt: null,
    createdAt: '2026-12-01T00:00:00Z', updatedAt: '2026-12-01T00:00:00Z' };
}
const memories = [memory('note', 'note', null), memory('preference', 'preference', '2027-01-01T00:00:00Z'),
  memory('decision', 'decision', '2027-01-01T00:00:00Z')];

test('saved memory filters combine type and actual retention without changing original results', () => {
  assert.deepEqual(filterSavedMemories(memories, 'all', 'expiring').map(item => item.id), ['preference', 'decision']);
  assert.deepEqual(filterSavedMemories(memories, 'note', 'kept').map(item => item.id), ['note']);
  assert.deepEqual(filterSavedMemories(memories, 'decision', 'kept'), []);
  assert.deepEqual(filterSavedMemories(memories, 'all', 'all'), memories);
  assert.equal(memories.length, 3);
});

test('memory workspace exposes labelled filters, loaded result count and actual saved content', () => {
  const html = renderToStaticMarkup(createElement(MemoryWorkspace, { projectId: 'project', memories,
    captureStatus: { queued: 0, processing: 0, completed: 0, skipped: 0, failed: 0 },
    settings: { autoCaptureEnabled: false, retentionDays: 90 }, onSearch: async () => {}, onCreate: async () => true,
    onDelete: async () => true, onSettingsChange: async () => true }));
  assert.match(html, /<legend>Filter loaded memories<\/legend>/u);
  assert.match(html, /Memory type<select/u);
  assert.match(html, /Retention<select/u);
  assert.match(html, /Showing 3 of 3 loaded memories/u);
  assert.match(html, /Saved preference/u);
});
