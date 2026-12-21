import assert from 'node:assert/strict';
import test from 'node:test';
import { discoverOwnedNotepad } from '../src/windows-notepad-discovery.js';
import { WindowsUiaError, type WindowsUiaService } from '../src/windows-uia.js';

test('read-only discovery retries rate limits and missing windows with bounded waits', async () => {
  let calls = 0; const waits: number[] = [];
  const service: Pick<WindowsUiaService, 'listWindows'> = { async listWindows() {
    calls++;
    if (calls === 1) throw new WindowsUiaError(429, 'WINDOWS_UIA_RATE_LIMITED');
    if (calls === 2) throw new Error('FIXTURE_WINDOW_NOT_UNIQUE');
    return { windows: [{ id: 'fixture', processName: 'notepad.exe', title: 'fixture', foreground: true }], truncated: false };
  } };
  await discoverOwnedNotepad(service, 'fixture', new AbortController().signal, async ms => { waits.push(ms); });
  assert.equal(calls, 3); assert.deepEqual(waits, [2500, 2500]);
});

test('discovery stops on unexpected errors, cancellation and exhaustion', async () => {
  let calls = 0;
  const service: Pick<WindowsUiaService, 'listWindows'> = { async listWindows() { calls++; throw new Error('FIXTURE_WINDOW_NOT_UNIQUE'); } };
  await assert.rejects(discoverOwnedNotepad(service, 'fixture', new AbortController().signal, async () => {}), /FIXTURE_DISCOVERY_EXHAUSTED/u);
  assert.equal(calls, 12);
  const controller = new AbortController(); controller.abort();
  await assert.rejects(discoverOwnedNotepad(service, 'fixture', controller.signal));
  assert.equal(calls, 12);
  await assert.rejects(discoverOwnedNotepad({ async listWindows() { throw new Error('unexpected'); } }, 'fixture', new AbortController().signal), /unexpected/u);
});
