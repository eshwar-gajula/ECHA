import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { HomeTaskComposer, isHomeTaskSubmitShortcut, submitHomeTaskDraft } from '../src/ui/home-task-composer';

test('quick task submission handles rejection and explicit failure without throwing', async () => {
  let received = '';
  assert.equal(await submitHomeTaskDraft(async text => { received = text; return true; }, '  Draft  '), true);
  assert.equal(received, 'Draft');
  assert.equal(await submitHomeTaskDraft(async () => false, 'Draft'), false);
  assert.equal(await submitHomeTaskDraft(async () => { throw new Error('private transport error'); }, 'Draft'), false);
});

test('quick composer has labelled controls and explains unavailable local execution', () => {
  const html = renderToStaticMarkup(createElement(HomeTaskComposer, { projectName: 'Project', onCreateTask: async () => true,
    onCreateAndStartLocalTask: async () => true, onOpenChat: () => {} }));
  assert.match(html, /aria-label="Create a quick task"/u);
  assert.match(html, /for="home-task-objective"/u);
  assert.match(html, /Connect a local model with tool calling/u);
  assert.match(html, /disabled=""[^>]*>Create and start locally/u);
});

test('composer prevents creation without a project', () => {
  const html = renderToStaticMarkup(createElement(HomeTaskComposer, { projectName: null, onCreateTask: async () => true, onOpenChat: () => {} }));
  assert.match(html, /Choose a project to create a task/u);
  assert.match(html, /<textarea[^>]*disabled=""/u);
});

test('quick task shortcut preserves multiline entry, modifiers and IME composition', () => {
  const event = { key: 'Enter', ctrlKey: true, metaKey: false, altKey: false, shiftKey: false,
    nativeEvent: { isComposing: false, keyCode: 13 } };
  assert.equal(isHomeTaskSubmitShortcut(event as never), true);
  assert.equal(isHomeTaskSubmitShortcut({ ...event, ctrlKey: false, metaKey: true } as never), true);
  for (const variation of [{ ctrlKey: false }, { shiftKey: true }, { altKey: true }, { key: 'Escape' },
    { nativeEvent: { isComposing: true, keyCode: 13 } }, { nativeEvent: { isComposing: false, keyCode: 229 } }]) {
    assert.equal(isHomeTaskSubmitShortcut({ ...event, ...variation } as never), false);
  }
});
