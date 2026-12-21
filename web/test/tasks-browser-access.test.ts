import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { Task } from '../src/api.js';
import { TasksWorkspace, validateBrowserTaskDownload } from '../src/ui/tasks-workspace.js';

const task: Task = {
  id: 'local-task-1', projectId: 'project-1', objective: 'Inspect the local preview', state: 'queued', revision: 0,
  evidence: null, createdAt: '2026-12-13T00:00:00.000Z', updatedAt: '2026-12-13T00:00:00.000Z'
};

function renderTasks(withBrowserRun: boolean): string {
  return renderToStaticMarkup(createElement(TasksWorkspace, {
    tasks: [task], selectedTaskId: task.id, runningTask: false, disabled: false, hasProject: true,
    onCreateTask: async () => true, onCancelTask: () => {}, onVerifyTask: async () => true,
    ...(withBrowserRun ? { onRunTask: () => {} } : {})
  }));
}

test('Tasks offers explicit exact-local-page browser access only for a selected queued task', () => {
  const markup = renderTasks(true);
  assert.match(markup, /Inspect a local test page/);
  assert.match(markup, /for="task-local-browser-url"/);
  assert.match(markup, /id="task-browser-screenshot-consent" type="checkbox"/);
  assert.doesNotMatch(markup.match(/<input id="task-browser-screenshot-consent"[^>]*>/)?.[0] ?? '', /checked=""/u,
    'screenshot consent is off by default');
  assert.match(markup, /Ollama on this computer/u);
  assert.match(markup, /Review the page first/u);
  assert.match(markup, /passwords, access codes, payment details, or other sensitive information/u);
  assert.match(markup, /stays in memory for this run/u);
  assert.match(markup, /is not saved in ECHA/u);
  assert.match(markup, /never sent to a cloud model/u);
  assert.match(markup, /type="url"/);
  assert.match(markup, /fresh browser profile/);
  assert.match(markup, /navigation, clicks, uploads, downloads, cookies and outside-site access require separate one-time review/);
  assert.match(markup, /Run with local browser/);
  assert.match(markup, /Approve one local form submission/);
  assert.match(markup, /Approve and submit once/);
  assert.match(markup, /exact form destination/);
  assert.match(markup, /same-origin POST request only if the page’s form matches that destination/);
  assert.match(markup, /task-browser-destination-url/);
  assert.match(markup, /task-browser-field-value/);
  assert.match(markup, /Review one same-origin link destination/);
  assert.match(markup, /task-browser-link-destination-url/);
  assert.match(markup, /task-browser-link-id/);
  assert.match(markup, /checks that the same link still points to that exact local destination/);
  assert.match(markup, /Review and navigate once/);
  assert.match(markup, /Review one local file upload/);
  assert.match(markup, /task-browser-upload-file/);
  assert.match(markup, /Approve and upload once/);
  assert.match(markup, /Review one local file download/);
  assert.match(markup, /task-browser-download-destination-url/);
  assert.match(markup, /task-browser-download-anchor-id/);
  assert.match(markup, /task-browser-download-file-name/);
  assert.match(markup, /task-browser-download-media-type/);
  assert.match(markup, /task-browser-download-max-bytes/);
  assert.match(markup, /Approve and download once/);
  assert.match(markup, /short-lived one-use save handoff/);
  assert.match(markup, /disabled=""/g, 'the run action stays disabled until a loopback URL is entered');
  assert.doesNotMatch(renderTasks(false), /Inspect a local test page/);
});

test('local browser download review accepts only safe matching types and a bounded byte limit', () => {
  assert.deepEqual(validateBrowserTaskDownload('report.pdf', 'application/pdf', 512 * 1024), { valid: true, mediaType: 'application/pdf' });
  assert.deepEqual(validateBrowserTaskDownload('summary.json', 'application/json', 1000), { valid: true, mediaType: 'application/json' });
  assert.equal(validateBrowserTaskDownload('report.pdf', 'text/plain', 1000).valid, false);
  assert.equal(validateBrowserTaskDownload('../report.pdf', 'application/pdf', 1000).valid, false);
  assert.equal(validateBrowserTaskDownload('CON.txt', 'text/plain', 1000).valid, false);
  assert.equal(validateBrowserTaskDownload('report.pdf', 'application/pdf', 512 * 1024 + 1).valid, false);
  assert.equal(validateBrowserTaskDownload('report.pdf', 'application/pdf', 0).valid, false);
});

test('Tasks shows an accessible save action for a one-use local file handoff', () => {
  const markup = renderToStaticMarkup(createElement(TasksWorkspace, {
    tasks: [task], selectedTaskId: task.id, runningTask: false, disabled: false, hasProject: true,
    browserDownload: { taskId: task.id, fileName: 'report.pdf', byteLength: 1024, blob: new Blob(['%PDF-']) },
    onSaveBrowserDownload: () => {}, onDismissBrowserDownload: () => {},
    onCreateTask: async () => true, onCancelTask: () => {}, onVerifyTask: async () => true
  }));
  assert.match(markup, /Your file is ready/);
  assert.match(markup, /report\.pdf/);
  assert.match(markup, /Save to this device/);
  assert.match(markup, /Dismiss/);
  assert.match(markup, /not sent to the model or saved to task history/);
});
