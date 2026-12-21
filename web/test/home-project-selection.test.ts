import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { HomeTaskComposer } from '../src/ui/home-task-composer';

test('Home offers a project selection action before task creation', () => {
  const props = { projectName: null, onCreateTask: async () => true, onOpenChat() {} };
  const html = renderToStaticMarkup(createElement(HomeTaskComposer, { ...props, onOpenProjects() {} }));
  assert.match(html, /aria-describedby="home-project-required"/u);
  assert.match(html, /<button[^>]*>Choose a project<\/button>/u);
  assert.match(html, /<textarea[^>]*disabled=""/u);
  assert.doesNotMatch(renderToStaticMarkup(createElement(HomeTaskComposer, { ...props, projectName: 'Project', onOpenProjects() {} })),
    /<button[^>]*>Choose a project<\/button>/u);
});
