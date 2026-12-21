import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { PersonalAgentStopControl } from '../src/ui/personal-agent-stop-control.js';

test('stopping automation has a named explicit action and never runs on render', () => {
  for (const kind of ['schedule', 'trigger'] as const) {
    let calls = 0;
    const html = renderToStaticMarkup(createElement(PersonalAgentStopControl, { kind, name: 'Fixture', pending: false,
      onConfirm: async () => { calls++; return true; } }));
    assert.match(html, kind === 'schedule' ? /aria-label="Disable schedule: Fixture"/u : /aria-label="Revoke trigger: Fixture"/u);
    assert.equal(calls, 0);
  }
});
