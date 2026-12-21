import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { handedOffNotepadTransport, ownedNotepadTransport, runNotepadFixtureActions } from '../src/windows-notepad-probe.js';
import { WindowsUiaService, type WindowsUiaTransport } from '../src/windows-uia.js';

const filename = 'echa-uia-' + 'a'.repeat(32) + '.txt';
const identity = { hwnd: '321', process_id: 987, creation_time: '123456789', session_id: 1 };
const window = { identity, process_name: 'notepad.exe', title: filename + ' - Notepad', foreground: true };
const bounds = { left: 0, top: 0, right: 100, bottom: 30 };
const node = (controlType: number, name: string, automationId = '') => ({
  depth: 1, processId: identity.process_id, controlType, name, automationId, password: false, focused: false, bounds
});

test('handoff pins only a unique newly created independently verified fixture window', async () => {
  let windows = [window], truncated = false, verified = true, pins = 0, actions = 0;
  const base: WindowsUiaTransport = {
    async enumerate() { return { windows, truncated }; },
    async inspect() { return {}; }, async act() { actions++; return {}; }
  };
  const transport = handedOffNotepadTransport(base, filename, '123456789', async () => verified, () => { pins++; });
  await assert.rejects(async () => transport.act(identity, { kind: 'invoke', controlType: 50000,
    automationId: '', expectedName: 'Save', expectedBounds: bounds }), /FIXTURE_IDENTITY_CHANGED/u);
  truncated = true; await assert.rejects(transport.enumerate(), /NOT_UNIQUE/u); truncated = false;
  windows = [window, { ...window, identity: { ...identity, hwnd: '322' } }];
  await assert.rejects(transport.enumerate(), /NOT_UNIQUE/u);
  windows = [{ ...window, identity: { ...identity, creation_time: '123456788' } }];
  await assert.rejects(transport.enumerate(), /IDENTITY_CHANGED/u);
  windows = [window]; verified = false;
  await assert.rejects(transport.enumerate(), /NOT_UNIQUE/u);
  verified = true; await transport.enumerate(); assert.equal(pins, 1);
  windows = [{ ...window, identity: { ...identity, hwnd: '322' } }];
  await assert.rejects(transport.enumerate(), /IDENTITY_CHANGED/u);
  assert.equal(actions, 0);
});

test('fixture transport refuses other processes, titles, identity changes and unpinned actions', async () => {
  let windows = [{ ...window, identity: { ...identity, process_id: 111 } }];
  let calls = 0;
  const base: WindowsUiaTransport = {
    async enumerate() { return { windows, truncated: false }; },
    async inspect() { calls++; return {}; }, async act() { calls++; return {}; }
  };
  const transport = ownedNotepadTransport(base, identity.process_id, filename);
  assert.throws(() => transport.inspect(identity), /FIXTURE_IDENTITY_CHANGED/u);
  await assert.rejects(transport.enumerate(), /FIXTURE_WINDOW_NOT_UNIQUE/u);
  windows = [{ ...window, title: 'Unrelated Notepad' }];
  await assert.rejects(transport.enumerate(), /FIXTURE_WINDOW_NOT_UNIQUE/u);
  windows = [window]; await transport.enumerate();
  windows = [{ ...window, identity: { ...identity, creation_time: '987654321' } }];
  await assert.rejects(transport.enumerate(), /FIXTURE_IDENTITY_CHANGED/u);
  assert.throws(() => transport.act({ ...identity, hwnd: '999' }, { kind: 'invoke', controlType: 50000,
    automationId: '', expectedName: 'Save', expectedBounds: bounds }), /FIXTURE_IDENTITY_CHANGED/u);
  assert.equal(calls, 0);
});

test('approved fixture edits and saves use real service grants and verify exact disk content', async () => {
  const directory = await realpath(await mkdtemp(join(tmpdir(), 'echa-notepad-test-')));
  const file = join(directory, filename), expected = 'Approved fixture text\n';
  await writeFile(file, 'Initial');
  let value = '', menu = false;
  const actions: string[] = [];
  const base: WindowsUiaTransport = {
    async enumerate() { return { windows: [window], truncated: false }; },
    async inspect() { return { nodes: [node(50030, 'Text editor'), node(50011, 'File'),
      ...(menu ? [node(50011, 'Save')] : [])], visited: menu ? 3 : 2, truncated: false }; },
    async act(_target, action) {
      actions.push(action.kind === 'set-value' ? 'edit' : action.expectedName);
      if (action.kind === 'set-value') value = action.value;
      else if (action.expectedName === 'File') menu = true;
      else if (action.expectedName === 'Save') await writeFile(file, value);
      return { kind: action.kind, performed: true };
    }
  };
  const service = new WindowsUiaService(ownedNotepadTransport(base, identity.process_id, filename), 'win32');
  try {
    await runNotepadFixtureActions(service, 'fixture', expected, file, directory, AbortSignal.timeout(5000));
    assert.deepEqual(actions, ['edit', 'File', 'Save']);
    assert.equal(await readFile(file, 'utf8'), expected);
  } finally { service.dispose(); await rm(directory, { recursive: true, force: true }); }
});

test('ambiguous controls and unowned paths fail before any action', async () => {
  const directory = await realpath(await mkdtemp(join(tmpdir(), 'echa-notepad-test-')));
  const file = join(directory, filename);
  await writeFile(file, 'Initial');
  let actions = 0;
  const base: WindowsUiaTransport = {
    async enumerate() { return { windows: [window], truncated: false }; },
    async inspect() { return { nodes: [node(50030, 'Editor'), node(50030, 'Other editor')], visited: 2, truncated: false }; },
    async act() { actions++; return {}; }
  };
  const service = new WindowsUiaService(ownedNotepadTransport(base, identity.process_id, filename), 'win32');
  try {
    await assert.rejects(runNotepadFixtureActions(service, 'fixture', 'Text', file, tmpdir(), AbortSignal.timeout(5000)), /INVALID_FIXTURE_FILE/u);
    await assert.rejects(runNotepadFixtureActions(service, 'fixture', 'Text', file, directory, AbortSignal.timeout(5000)), /FIXTURE_EDITOR_NOT_UNIQUE/u);
    assert.equal(actions, 0);
  } finally { service.dispose(); await rm(directory, { recursive: true, force: true }); }
});
