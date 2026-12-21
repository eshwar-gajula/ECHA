import assert from 'node:assert/strict';
import test from 'node:test';
import { terminalCloseOutcome } from '../src/terminal-sessions.js';

test('a helper exit without a PTY child receipt cannot be reported as a successful command', () => {
  for (const code of [0, 1, null]) {
    assert.deepEqual(terminalCloseOutcome(true, undefined, code), { code: null, state: 'interrupted', text: 'PTY_EXIT_UNCONFIRMED' });
    assert.deepEqual(terminalCloseOutcome(true, undefined, code, 'CANCELLED'), { code: null, state: 'interrupted', text: 'PTY_EXIT_UNCONFIRMED' });
  }
});

test('PTY receipt determines command exit while pipe termination remains uncertain', () => {
  assert.deepEqual(terminalCloseOutcome(true, 7, 0), { code: 7, state: 'exited', text: 'EXITED' });
  assert.deepEqual(terminalCloseOutcome(true, 1, 0, 'TIMEOUT'), { code: 1, state: 'exited', text: 'STOPPED_AFTER_TIMEOUT' });
  assert.deepEqual(terminalCloseOutcome(false, undefined, 0, 'CANCELLED'), { code: 0, state: 'interrupted', text: 'TERMINATION_UNCERTAIN' });
  assert.deepEqual(terminalCloseOutcome(false, undefined, 7), { code: 7, state: 'exited', text: 'EXITED' });
});
