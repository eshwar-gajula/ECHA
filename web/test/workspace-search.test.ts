import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement, isValidElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient } from '@tanstack/react-query';
import { matchingWorkspaceTasks, normalizeWorkspaceQuery, workspaceSearchSummary, WorkspaceSearchMatches, WorkspaceTaskMemoryMatches,
  isWorkspaceSemanticReady, workspaceFileSearchOptions, WorkspaceFileSearchMethod } from '../src/ui/workspace-search';
import { createApi, type MemoryItem, type Task } from '../src/api';

const message = { messageId: 'm1', conversationId: 'c1', title: 'Project discussion', createdAt: '2026-01-01', excerpt: 'A matching message' };
const file = { sourceId: 's1', path: 'src/main.ts', sha256: 'abc123', excerpt: 'A matching file', bytes: 15, modifiedAt: '', indexedAt: '', startLine: 4, endLine: 8 };

function buttons(node: ReactNode): Array<{ onClick: () => void }> {
  if (Array.isArray(node)) return node.flatMap(buttons);
  if (!isValidElement<{ children?: ReactNode; onClick?: () => void }>(node)) return [];
  return [...(node.type === 'button' && node.props.onClick ? [{ onClick: node.props.onClick }] : []), ...buttons(node.props.children)];
}

test('workspace query is trimmed and bounded before requests', () => {
  assert.equal(normalizeWorkspaceQuery('  file  '), 'file');
  assert.equal(normalizeWorkspaceQuery('x'.repeat(200)).length, 120);
  assert.equal(normalizeWorkspaceQuery('  '), '');
});

test('search status distinguishes loading, partial failure, and unavailable sources', () => {
  assert.equal(workspaceSearchSummary(false, false, 0, 0), 'Searching project…');
  assert.equal(workspaceSearchSummary(true, true, 2, 1), 'Searching project…');
  assert.equal(workspaceSearchSummary(true, false, 0, 0), '0 project matches');
  assert.equal(workspaceSearchSummary(true, false, 1, 1), '1 project match from available sources. 1 source is unavailable.');
  assert.equal(workspaceSearchSummary(true, false, 0, 3), 'Project search is unavailable. Retry the individual searches below.');
  assert.equal(workspaceSearchSummary(true, false, 2, 3), '2 project matches from available sources. 3 sources are unavailable.');
});

test('results expose distinct accessible sections and pass exact message and hash-bound file references', () => {
  const opened: unknown[][] = [];
  const props = { messages: [message], files: [file], truncated: false,
    onOpenMessage: (...args: [string, string]) => { opened.push(args); },
    onOpenFile: (...args: [string, string, number, number]) => { opened.push(args); } };
  const markup = renderToStaticMarkup(createElement(WorkspaceSearchMatches, props));
  assert.match(markup, /Matching messages/);
  assert.match(markup, /Matching files/);
  assert.match(markup, /src\/main\.ts/);
  buttons(WorkspaceSearchMatches(props)).forEach(button => button.onClick());
  assert.deepEqual(opened, [['c1', 'm1'], ['s1', 'abc123', 4, 8]]);
});

test('result display is bounded and announces truncation', () => {
  const props = { messages: Array.from({ length: 12 }, (_, i) => ({ ...message, messageId: String(i) })),
    files: Array.from({ length: 12 }, (_, i) => ({ ...file, sourceId: String(i) })), truncated: false,
    onOpenMessage() {}, onOpenFile() {} };
  const markup = renderToStaticMarkup(createElement(WorkspaceSearchMatches, props));
  assert.equal(buttons(WorkspaceSearchMatches(props)).length, 20);
  assert.match(markup, /up to 10 recent messages/);
  assert.match(markup, /up to 10 file matches/);
});

test('task and memory results remain scoped and navigate to exact IDs', () => {
  const tasks = [
    { id: 't1', projectId: 'p1', objective: 'Review build', state: 'queued', updatedAt: '2026-01-01' },
    { id: 't2', projectId: 'p2', objective: 'Review build', state: 'running', updatedAt: '2026-01-02' }
  ] as Task[];
  const memories = [
    { id: 'm1', projectId: 'p1', content: 'Build preference', memoryType: 'note' },
    { id: 'm2', projectId: 'p2', content: 'Private build', memoryType: 'note' }
  ] as MemoryItem[];
  assert.deepEqual(matchingWorkspaceTasks(tasks, 'p1', ' BUILD ').map(task => task.id), ['t1']);
  assert.deepEqual(matchingWorkspaceTasks(tasks, 'p1', 'b'), []);
  const opened: string[] = [];
  const props = { tasks, memories, projectId: 'p1', onOpenTask: (id: string) => opened.push(id), onOpenMemory: (id: string) => opened.push(id) };
  const markup = renderToStaticMarkup(createElement(WorkspaceTaskMemoryMatches, props));
  assert.match(markup, /Matching tasks/); assert.match(markup, /Matching memories/); assert.doesNotMatch(markup, /Private build/);
  buttons(WorkspaceTaskMemoryMatches(props)).forEach(button => button.onClick());
  assert.deepEqual(opened, ['t1', 'm1']);
});

test('meaning search requires a configured, ready local index and exposes recovery accessibly', () => {
  assert.equal(isWorkspaceSemanticReady(undefined), false);
  assert.equal(isWorkspaceSemanticReady({ configured: false, state: 'ready' }), false);
  assert.equal(isWorkspaceSemanticReady({ configured: true, state: 'stale' }), false);
  assert.equal(isWorkspaceSemanticReady({ configured: true, configurationError: true, state: 'ready' }), false);
  assert.equal(isWorkspaceSemanticReady({ configured: true, state: 'ready' }), true);
  const props = { mode: 'semantic' as const, onChange() {}, statusError: true, onRetry() {} };
  const markup = renderToStaticMarkup(createElement(WorkspaceFileSearchMethod, props));
  assert.match(markup, /for="workspace-file-search-mode"/);
  assert.match(markup, /value="semantic" disabled=""/);
  assert.match(markup, /value="hybrid" disabled=""/);
  assert.match(markup, /role="alert"/);
  assert.match(markup, /Retry index status/);
  const ready = renderToStaticMarkup(createElement(WorkspaceFileSearchMethod, {
    ...props, statusError: false, status: { configured: true, state: 'ready' }
  }));
  assert.doesNotMatch(ready, /disabled=""|role="alert"/);
});

test('file searches use the actual project API and separate cache entries by method and project', async () => {
  const originalFetch = globalThis.fetch;
  const calls: Array<{ url: string; signal: AbortSignal | null | undefined }> = [];
  globalThis.fetch = async (input, init) => {
    calls.push({ url: String(input), signal: init?.signal });
    return new Response(JSON.stringify({ results: [file], staleCount: 0, needsSync: false }),
      { status: 200, headers: { 'Content-Type': 'application/json' } });
  };
  const cache = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  try {
    const client = createApi('test-token');
    const lexical = workspaceFileSearchOptions(client, 'p/1', 'a & b', 'lexical');
    const semantic = workspaceFileSearchOptions(client, 'p/1', 'a & b', 'semantic');
    const hybrid = workspaceFileSearchOptions(client, 'p/1', 'a & b', 'hybrid');
    const other = workspaceFileSearchOptions(client, 'p2', 'a & b', 'semantic');
    assert.notDeepEqual(lexical.queryKey, semantic.queryKey);
    assert.notDeepEqual(semantic.queryKey, hybrid.queryKey);
    assert.notDeepEqual(semantic.queryKey, other.queryKey);
    const result = await cache.fetchQuery(semantic);
    assert.equal(result.results[0]?.sha256, file.sha256);
    await cache.fetchQuery(lexical);
    await cache.fetchQuery(other);
    await cache.fetchQuery(hybrid);
    assert.deepEqual(calls.map(call => call.url), [
      '/v1/projects/p%2F1/knowledge/search?q=a%20%26%20b&mode=semantic',
      '/v1/projects/p%2F1/knowledge/search?q=a%20%26%20b',
      '/v1/projects/p2/knowledge/search?q=a%20%26%20b&mode=semantic',
      '/v1/projects/p%2F1/knowledge/search?q=a%20%26%20b&mode=hybrid'
    ]);
    assert.ok(calls.every(call => call.signal instanceof AbortSignal));
  } finally { cache.clear(); globalThis.fetch = originalFetch; }
});

test('cancelling a file search aborts its in-flight request', async () => {
  const originalFetch = globalThis.fetch;
  let received: AbortSignal | null | undefined;
  globalThis.fetch = async (_input, init) => {
    received = init?.signal;
    return await new Promise<Response>((_resolve, reject) => {
      received?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), { once: true });
    });
  };
  const cache = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  try {
    const options = workspaceFileSearchOptions(createApi('test-token'), 'p1', 'query', 'semantic');
    const pending = cache.fetchQuery(options).catch(() => null);
    await cache.cancelQueries({ queryKey: options.queryKey });
    await pending;
    assert.equal(received?.aborted, true);
  } finally { cache.clear(); globalThis.fetch = originalFetch; }
});
