import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { copyTextToClipboard } from '../src/clipboard.js';
import { MessageCopy } from '../src/ui/message-copy.js';

test('copies the exact original Markdown and reports unavailable or denied clipboard access', async () => {
  const source = '# Heading\n\n```ts\nconst x = "<tag>";\n```\n';
  let copied = '';
  assert.equal(await copyTextToClipboard(source, { writeText: async value => { copied = value; } }), 'copied');
  assert.equal(copied, source);
  assert.equal(await copyTextToClipboard(source, undefined), 'failed');
  assert.equal(await copyTextToClipboard(source, { writeText: async () => { throw new Error('denied'); } }), 'failed');
});

test('message copy has an accessible action and disables empty messages', () => {
  const populated = renderToStaticMarkup(createElement(MessageCopy, { text: 'Answer' }));
  const empty = renderToStaticMarkup(createElement(MessageCopy, { text: '' }));
  assert.match(populated, /aria-label="Copy message"/);
  assert.doesNotMatch(populated, /disabled=""/);
  assert.match(empty, /disabled=""/);
});
