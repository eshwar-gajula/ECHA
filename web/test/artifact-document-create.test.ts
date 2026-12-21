import assert from 'node:assert/strict';
import { test } from 'node:test';
import { validNewArtifactDocument } from '../src/ui/artifact-document-create';

test('document creation validates titles and UTF-8 body size before submission', () => {
  assert.equal(validNewArtifactDocument('Release notes', '# Details\nReady'), true);
  assert.equal(validNewArtifactDocument('Résumé 1', 'é'.repeat(125_000)), true);
  for (const [title, body] of [['', 'body'], [' ../bad', 'body'], ['a'.repeat(61), 'body'], ['Notes', ' '],
    ['Notes', '\0'], ['Notes', 'é'.repeat(125_001)], ['Notes', '\uD800']]) {
    assert.equal(validNewArtifactDocument(title!, body!), false);
  }
});
