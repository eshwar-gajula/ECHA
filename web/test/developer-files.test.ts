import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createApi } from '../src/api.js';
import { DeveloperFilesPanel } from '../src/ui/developer-files.js';

test('Developer file explorer offers a clear task-bound empty state and responsive accessible controls', () => {
  const queryClient = new QueryClient();
  const html = renderToStaticMarkup(createElement(QueryClientProvider, { client: queryClient }, createElement(DeveloperFilesPanel, {
    client: createApi('developer-files-static-test-token'), projectId: 'project-one', taskId: null, taskState: null,
    projectScopeGeneration: 1, onCreatePatch: async () => {}
  })));
  assert.match(html, /Files and editor/);
  assert.match(html, /TASK-BOUND WORKSPACE/);
  assert.match(html, /Select an engineering task/);
  assert.match(html, /verified workspace folder/);
  assert.doesNotMatch(html, /<input|Loading the local code editor/);
  const editor = readFileSync(new URL('../src/ui/monaco-editor-view.tsx', import.meta.url), 'utf8');
  assert.match(editor, /ariaLabel: 'Code editor for ' \+ path/);
  assert.match(editor, /querySelector\('textarea'\)\?\.setAttribute\('aria-label', editorLabel\)/);
  assert.match(editor, /createDiffEditor/);
  assert.match(editor, /originalModel\?\.dispose\(\)/);
  assert.match(editor, /modifiedModel\?\.dispose\(\)/);
  assert.match(editor, /getModelMarkers\(\{ resource: model\.uri \}\)/);
  assert.match(editor, /onDidChangeMarkers/);
  assert.match(editor, /revealLineInCenter/);
  const panel = readFileSync(new URL('../src/ui/developer-files.tsx', import.meta.url), 'utf8');
  assert.match(panel, /original=\{currentDraft\.originalText\} modified=\{currentDraft\.text\}/);
  assert.match(panel, /staleDraft \|\| taskState !== 'running'/);
  const css = readFileSync(new URL('../src/ui/developer-files.css', import.meta.url), 'utf8');
  assert.match(css, /@media \(max-width: 900px\)/);
  assert.match(css, /@media \(max-width: 540px\)/);
  assert.match(css, /:focus-visible/);
});
