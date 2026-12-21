import assert from 'node:assert/strict';
import test from 'node:test';
import { filterWorkspaceCommands, isCommandPaletteShortcut } from '../src/ui/command-palette';

const commands = [
  { id: 'activity', label: 'Open Activity', keywords: 'events timeline', run() {} },
  { id: 'developer', label: 'Open Developer', keywords: 'code terminal', run() {} }
];

test('workspace action search matches all words in labels and keywords', () => {
  assert.deepEqual(filterWorkspaceCommands(commands, '  ').map(item => item.id), ['activity', 'developer']);
  assert.deepEqual(filterWorkspaceCommands(commands, 'OPEN terminal').map(item => item.id), ['developer']);
  assert.deepEqual(filterWorkspaceCommands(commands, 'missing'), []);
});

test('palette shortcut excludes composition, modifiers and unrelated keys', () => {
  const event = { key: 'k', ctrlKey: true, metaKey: false, altKey: false, shiftKey: false, isComposing: false };
  assert.equal(isCommandPaletteShortcut(event), true);
  assert.equal(isCommandPaletteShortcut({ ...event, ctrlKey: false, metaKey: true, key: 'K' }), true);
  for (const change of [{ altKey: true }, { shiftKey: true }, { isComposing: true }, { key: 'j' }, { ctrlKey: false }])
    assert.equal(isCommandPaletteShortcut({ ...event, ...change }), false);
});
