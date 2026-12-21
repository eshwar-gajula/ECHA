import assert from 'node:assert/strict';
import { test } from 'node:test';
import { imageObservationMemoryContent } from '../web/src/image-observation-memory.js';

const image = { id: '12345678-1234-4123-8123-123456789abc', sha256: 'a'.repeat(64) };
const result = { model: 'vision:latest', providerId: 'local-ollama', text: 'A green square.' };

test('reviewed image notes retain provenance and only the edited observation', () => {
  const note = imageObservationMemoryContent(image, result, '  A green object.  ');
  assert.ok(note?.includes(image.id)); assert.ok(note?.includes(image.sha256));
  assert.ok(note?.includes('vision:latest')); assert.ok(note?.includes('local-ollama'));
  assert.ok(note?.endsWith('A green object.')); assert.ok(!note?.includes(result.text));
});

test('invalid provenance, control characters and oversized notes are rejected', () => {
  for (const text of ['', '\u202eunsafe', 'x'.repeat(4000)]) assert.equal(imageObservationMemoryContent(image, result, text), null);
  assert.equal(imageObservationMemoryContent({ ...image, sha256: 'invalid' }, result, 'Observation'), null);
  assert.equal(imageObservationMemoryContent(image, { ...result, providerId: 'untrusted\nname' }, 'Observation'), null);
});
