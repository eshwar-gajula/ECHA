import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { Task } from '../src/api.js';
import { MAX_BROWSER_TASK_UPLOAD_BYTES } from '../src/api.js';
import { TasksWorkspace, validateBrowserTaskUpload } from '../src/ui/tasks-workspace.js';

const task: Task = {
  id: 'local-upload-task', projectId: 'project-1', objective: 'Upload the reviewed local report', state: 'queued', revision: 0,
  evidence: null, createdAt: '2026-12-14T00:00:00.000Z', updatedAt: '2026-12-14T00:00:00.000Z'
};

function renderTasks(options: { runningTask?: boolean; withRunTask?: boolean } = {}): string {
  return renderToStaticMarkup(createElement(TasksWorkspace, {
    tasks: [task], selectedTaskId: task.id, runningTask: options.runningTask ?? false, disabled: false, hasProject: true,
    onCreateTask: async () => true, onCancelTask: () => {}, onVerifyTask: async () => true,
    ...(options.withRunTask === false ? {} : { onRunTask: () => Promise.resolve(true) })
  }));
}

function buttonOpeningTag(markup: string, label: string): string {
  const labelIndex = markup.indexOf(label);
  assert.notEqual(labelIndex, -1, `Expected button text: ${label}`);
  const start = markup.lastIndexOf('<button', labelIndex);
  const end = markup.indexOf('>', start);
  return markup.slice(start, end + 1);
}

function inputOpeningTag(markup: string, id: string): string {
  const match = markup.match(new RegExp(`<input\\b[^>]*\\bid="${id}"[^>]*>`, 'u'));
  assert.ok(match, `Expected input with id ${id}`);
  return match[0];
}

test('browser upload panel labels the exact loopback form, file field, submitter, destination, and picker', () => {
  const markup = renderTasks();
  assert.match(markup, /Review one local file upload/);
  assert.match(markup, /for="task-browser-upload-destination-url"/);
  assert.match(markup, /for="task-browser-upload-form-id"/);
  assert.match(markup, /for="task-browser-upload-input-id"/);
  assert.match(markup, /for="task-browser-upload-field-name"/);
  assert.match(markup, /for="task-browser-upload-submit-id"/);
  assert.match(markup, /for="task-browser-upload-file"/);
  assert.match(inputOpeningTag(markup, 'task-browser-upload-destination-url'), /type="url"/);
  assert.match(markup, /same loopback origin as the page/);
  assert.match(markup, /The upload is never retried automatically if its outcome is uncertain/);
  const picker = inputOpeningTag(markup, 'task-browser-upload-file');
  assert.match(picker, /type="file"/);
  assert.match(picker, /accept="\.txt,\.csv,\.json,\.pdf"/);
  assert.match(picker, /disabled=""/, 'the file picker requires a valid local page first');
  assert.match(markup, /id="task-browser-upload-help"/);
  assert.match(markup, /id="task-browser-upload-id-help"/);
  assert.match(markup, /id="task-browser-upload-field-name-help"/);
});

test('browser upload requires explicit one-time approval and is unavailable until a file is selected', () => {
  const markup = renderTasks();
  const confirmation = inputOpeningTag(markup, 'task-browser-upload-confirm');
  assert.match(confirmation, /type="checkbox"/);
  assert.doesNotMatch(confirmation, /checked=""/u, 'upload approval starts unchecked');
  assert.match(markup, /I approve sending the selected file once to the destination above/);
  assert.match(markup, /This is a one-time approval for the selected file, exact form, file input, submit button, and destination/);
  assert.match(buttonOpeningTag(markup, 'Approve and upload once'), /disabled=""/u);
  assert.doesNotMatch(markup, /contentBase64|data:[^ ]*;base64/u, 'no file bytes or Base64 are rendered into markup');
});

test('browser upload controls are absent without task execution and busy runs disable the picker and approval', () => {
  assert.doesNotMatch(renderTasks({ withRunTask: false }), /Review one local file upload/);

  const markup = renderTasks({ runningTask: true });
  assert.match(inputOpeningTag(markup, 'task-browser-upload-file'), /disabled=""/u);
  assert.match(inputOpeningTag(markup, 'task-browser-upload-confirm'), /disabled=""/u);
  assert.match(buttonOpeningTag(markup, 'Approve and upload once'), /disabled=""/u);
  assert.match(markup, /The task runner is busy/);
});

test('browser upload accepts supported non-empty files through exactly 512 KiB', () => {
  for (const [fileName, mediaType] of [
    ['report.txt', 'text/plain'], ['table.CSV', 'text/csv'], ['settings.json', 'application/json'], ['scan.pdf', 'application/pdf']
  ] as const) {
    assert.deepEqual(validateBrowserTaskUpload(fileName, 1), { valid: true, mediaType });
  }
  assert.deepEqual(validateBrowserTaskUpload('maximum.csv', MAX_BROWSER_TASK_UPLOAD_BYTES), { valid: true, mediaType: 'text/csv' });
});

test('browser upload rejects empty, oversized, unsupported, and unsafe filenames before reading bytes', () => {
  assert.deepEqual(validateBrowserTaskUpload('empty.txt', 0), { valid: false, message: 'Choose a non-empty file.' });
  assert.deepEqual(validateBrowserTaskUpload('large.pdf', MAX_BROWSER_TASK_UPLOAD_BYTES + 1), {
    valid: false, message: 'This file is larger than 512 KiB. Choose a smaller file.'
  });
  assert.deepEqual(validateBrowserTaskUpload('archive.zip', 1), {
    valid: false, message: 'Choose a .txt, .csv, .json, or .pdf file.'
  });
  assert.deepEqual(validateBrowserTaskUpload('NUL.txt', 1), {
    valid: false, message: 'This file name cannot be used for a local browser upload.'
  });
  assert.deepEqual(validateBrowserTaskUpload('unsafe name;.csv', 1), {
    valid: false, message: 'This file name cannot be used for a local browser upload.'
  });
});
