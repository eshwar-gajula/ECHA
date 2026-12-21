import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { COMPOSER_SEND_MODE_KEY, ComposerSendPreferences, composerShortcutHint, readComposerSendMode,
  saveComposerSendMode, shouldSubmitComposer } from '../src/ui/message-draft-input';

function key(overrides: Record<string, unknown> = {}) {
  return { key: 'Enter', shiftKey: false, ctrlKey: false, metaKey: false, altKey: false,
    nativeEvent: { isComposing: false, keyCode: 13 }, ...overrides } as Parameters<typeof shouldSubmitComposer>[0];
}

test('default shortcut sends only plain Enter and preserves line breaks and composition', () => {
  assert.equal(shouldSubmitComposer(key(), 'enter'), true);
  for (const event of [key({ shiftKey: true }), key({ ctrlKey: true }), key({ metaKey: true }), key({ altKey: true }),
    key({ key: 'Escape' }), key({ nativeEvent: { isComposing: true, keyCode: 13 } }),
    key({ nativeEvent: { isComposing: false, keyCode: 229 } })]) assert.equal(shouldSubmitComposer(event, 'enter'), false);
});

test('modified shortcut supports both platforms while leaving plain and shifted Enter for editing', () => {
  assert.equal(shouldSubmitComposer(key(), 'modified-enter'), false);
  assert.equal(shouldSubmitComposer(key({ ctrlKey: true }), 'modified-enter'), true);
  assert.equal(shouldSubmitComposer(key({ metaKey: true }), 'modified-enter'), true);
  assert.equal(shouldSubmitComposer(key({ ctrlKey: true, shiftKey: true }), 'modified-enter'), false);
  assert.equal(shouldSubmitComposer(key({ ctrlKey: true, nativeEvent: { isComposing: true } }), 'modified-enter'), false);
});

test('preference storage is bounded and survives unavailable or invalid storage', () => {
  const values = new Map<string, string>();
  const storage = { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key, value); } };
  assert.equal(readComposerSendMode(storage), 'enter');
  saveComposerSendMode(storage, 'modified-enter');
  assert.equal(values.get(COMPOSER_SEND_MODE_KEY), 'modified-enter');
  assert.equal(readComposerSendMode(storage), 'modified-enter');
  values.set(COMPOSER_SEND_MODE_KEY, 'unknown');
  assert.equal(readComposerSendMode(storage), 'enter');
  assert.equal(readComposerSendMode({ getItem() { throw new Error('disabled'); } }), 'enter');
  assert.doesNotThrow(() => saveComposerSendMode({ setItem() { throw new Error('disabled'); } }, 'enter'));
});

test('settings and shortcut guidance have accessible labels', () => {
  const markup = renderToStaticMarkup(createElement(ComposerSendPreferences, { mode: 'modified-enter', onChange() {} }));
  assert.match(markup, /<summary>Composer settings<\/summary>/);
  assert.match(markup, /for="composer-send-mode"/);
  assert.match(markup, /value="modified-enter" selected=""/);
  assert.match(composerShortcutHint('modified-enter'), /Enter for a new line/);
  assert.match(composerShortcutHint('enter'), /Shift\+Enter/);
});
