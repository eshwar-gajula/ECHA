import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { MemoryItem } from '../src/api';
import { MemoryWorkspace } from '../src/ui/memory-workspace';

test('saved memories expose identified forget controls without an initially open confirmation', () => {
  const item: MemoryItem = { id: 'memory-1', projectId: 'project', content: 'Keep release notes concise', source: 'manual',
    memoryType: 'preference', confidence: 1, sourceMessageId: null, supersedesId: null, expiresAt: null,
    revision: 1, correctedAt: null, createdAt: '2026-12-01T00:00:00Z', updatedAt: '2026-12-01T00:00:00Z' };
  const html = renderToStaticMarkup(createElement(MemoryWorkspace, { projectId: 'project', memories: [item],
    captureStatus: { queued: 0, processing: 0, completed: 0, skipped: 0, failed: 0 },
    settings: { autoCaptureEnabled: false, retentionDays: 90 }, onSearch: async () => {}, onCreate: async () => true,
    onDelete: async () => true, onSettingsChange: async () => true }));
  assert.match(html, /id="forget-memory-memory-1"[^>]*aria-label="Forget memory: Keep release notes concise"/u);
  assert.doesNotMatch(html, /Confirm forgetting/u);
});
