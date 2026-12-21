import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { CloudProcessingDisclosure } from '../src/ui/cloud-processing-disclosure';

test('cloud processing disclosure identifies transferred context and offers an explicit choice', () => {
  const markup = renderToStaticMarkup(createElement(CloudProcessingDisclosure, { onConfirm() {}, onCancel() {} }));
  assert.match(markup, /role="group" aria-labelledby=/);
  for (const content of ['messages', 'project instructions', 'retrieved knowledge', 'memory', 'extracted attachment text',
    'workspace context', 'Image pixels stay with local vision services', 'Keep local only', 'Allow cloud processing']) {
    assert.ok(markup.includes(content), content);
  }
});
