import assert from 'node:assert/strict';
import test from 'node:test';
import { assertNotepadPreflight, assertNotepadWindowPreflight } from '../src/windows-notepad-preflight.js';

test('preflight allows only a successful clear process check', () => {
  assert.doesNotThrow(() => assertNotepadPreflight({ status: 0, stdout: 'clear\r\n' }));
  assert.throws(() => assertNotepadPreflight({ status: 0, stdout: 'running' }), /FIXTURE_NOTEPAD_ALREADY_RUNNING/u);
  for (const result of [
    { status: 1, stdout: 'clear' },
    { status: null, stdout: '' },
    { status: 0, stdout: 'clear', error: new Error('timeout') },
    { status: 0, stdout: 'unexpected' },
  ]) assert.throws(() => assertNotepadPreflight(result), /FIXTURE_PROCESS_CHECK_FAILED/u);
});

test('window preflight rejects existing Notepad windows and incomplete discovery', () => {
  assert.doesNotThrow(() => assertNotepadWindowPreflight({ windows: [{ processName: 'other.exe' }], truncated: false }));
  assert.throws(() => assertNotepadWindowPreflight({ windows: [{ processName: 'Notepad.EXE' }], truncated: false }), /FIXTURE_NOTEPAD_ALREADY_RUNNING/u);
  assert.throws(() => assertNotepadWindowPreflight({ windows: [], truncated: true }), /FIXTURE_PROCESS_CHECK_FAILED/u);
});
