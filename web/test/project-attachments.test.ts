import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createApi } from '../src/api';
import { parseProjectAttachmentPage, projectAttachmentsQueryOptions } from '../src/project-attachments';
import { ProjectAttachmentsPanel } from '../src/ui/project-attachments-panel';

const row = { id: 'attachment-1', conversationId: 'conversation-1', conversationView: 'archived' as const,
  messageId: 'message-1', name: 'notes.txt', format: 'text' as const, byteLength: 10, sha256: 'a'.repeat(64), createdAt: '2026-12-19T12:00:00Z' };

test('project file metadata validates scope references, bounds and duplicates', () => {
  assert.deepEqual(parseProjectAttachmentPage({ attachments: [row], nextCursor: null }), { attachments: [row], nextCursor: null });
  for (const value of [null, {}, { attachments: [row, row], nextCursor: null }, { attachments: [{ ...row, messageId: '../bad' }], nextCursor: null },
    { attachments: [{ ...row, sha256: 'bad' }], nextCursor: null }, { attachments: [{ ...row, conversationView: 'trash' }], nextCursor: null },
    { attachments: [row], nextCursor: 'a'.repeat(1025) }]) assert.throws(() => parseProjectAttachmentPage(value), /ECHA_INVALID_PROJECT_ATTACHMENTS/u);
});

test('project file requests preserve cursor and authentication and render isolated metadata', async () => {
  const original = globalThis.fetch, requests: Array<{ path: string; options: RequestInit | undefined }> = [];
  globalThis.fetch = async (input, options) => { requests.push({ path: String(input), options }); return Response.json({ attachments: [row], nextCursor: null }); };
  try {
    const client = createApi('fixture-token'), cache = new QueryClient();
    const page = await client.projectAttachments('a/b', 'opaque+cursor');
    assert.equal(requests[0]?.path, '/v1/projects/a%2Fb/attachments?limit=50&cursor=opaque%2Bcursor');
    assert.equal(new Headers(requests[0]?.options?.headers).get('Authorization'), 'Bearer fixture-token');
    await client.messageWindow('a', 'conversation-1', 'message-1', undefined, 'archived');
    await client.messagesAfter('a', 'conversation-1', 'message-1', undefined, 'archived');
    assert.match(requests[1]!.path, /messages\/message-1\/window\?view=archived$/u);
    assert.match(requests[2]!.path, /messages\/after\/message-1\?view=archived$/u);
    const options = projectAttachmentsQueryOptions(client, 'a');
    cache.setQueryData(options.queryKey, { pages: [page], pageParams: [null] });
    assert.equal(cache.getQueryData(projectAttachmentsQueryOptions(client, 'b').queryKey), undefined);
    const html = renderToStaticMarkup(createElement(QueryClientProvider, { client: cache,
      children: createElement(ProjectAttachmentsPanel, { client, projectId: 'a', onOpenMessage() {} }) }));
    assert.match(html, /Open conversation file: notes.txt/u);
    assert.match(html, /archived/u);
    cache.clear();
  } finally { globalThis.fetch = original; }
});
