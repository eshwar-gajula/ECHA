import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createApi, type TerminalSession } from '../src/api';
import { TerminalOutput, terminalText } from '../src/ui/terminal-output';

const session: TerminalSession = { id: 'session', command: 'git-object-check', cwd: '.', transport: 'conpty',
  state: 'running', exitCode: null, signal: null, outputTruncated: false,
  events: [{ sequence: 1, stream: 'state', text: 'RUNNING', at: '' }, { sequence: 2, stream: 'stdout', text: 'hello\r\n', at: '' },
    { sequence: 3, stream: 'stderr', text: 'warning', at: '' }] };

test('terminal transcript excludes state events and includes terminal outcome', () => {
  assert.equal(terminalText(session), 'hello\r\nwarning');
  assert.match(terminalText({ ...session, state: 'exited', exitCode: 1 }), /Exited: 1/u);
  assert.match(terminalText({ ...session, state: 'interrupted' }), /not replayed/u);
  assert.match(terminalText({ ...session, state: 'interrupted', events: [...session.events,
    { sequence: 4, stream: 'state', text: 'TERMINATION_UNCERTAIN', at: '' }] }), /termination could not be confirmed/u);
  assert.match(terminalText({ ...session, state: 'failed' }), /could not be started/u);
});

test('terminal provides an accessible transcript without accepting shell input', () => {
  const html = renderToStaticMarkup(createElement(TerminalOutput, { client: createApi('fixture-secret'), projectId: 'p', session }));
  assert.match(html, /Read-only terminal output/u);
  assert.match(html, /Accessible output transcript/u);
  assert.match(html, /warning/u);
  assert.doesNotMatch(html, /fixture-secret|<input|<textarea/u);
});

test('terminal resize sends bounded dimensions to the project session route', async () => {
  const original = globalThis.fetch;
  let call: { path: string; options: RequestInit } | undefined;
  globalThis.fetch = async (input, options = {}) => {
    call = { path: String(input), options }; return Response.json({ resized: true });
  };
  try {
    assert.deepEqual(await createApi('fixture').resizeTerminalSession('a/b', 's/1', 80, 24), { resized: true });
    assert.equal(call?.path, '/v1/projects/a%2Fb/terminal/sessions/s%2F1/resize');
    assert.equal(call?.options.method, 'POST');
    assert.deepEqual(JSON.parse(String(call?.options.body)), { cols: 80, rows: 24 });
    assert.equal(new Headers(call?.options.headers).get('authorization'), 'Bearer fixture');
  } finally { globalThis.fetch = original; }
});
