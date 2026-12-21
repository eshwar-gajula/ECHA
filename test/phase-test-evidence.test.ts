import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import test from 'node:test';
import { phaseFailureLocation } from '../scripts/phase-test-evidence.mjs';

test('phase failure evidence contains only selected relative locations', () => {
  const root = resolve('fixture');
  const event = { type: 'test:fail', data: { file: resolve(root, 'test', 'example.test.ts'), line: 12, column: 3,
    name: 'private test name', details: { error: new Error('private exception') } } };
  assert.deepEqual(phaseFailureLocation(event, root, ['example']), { file: 'example', line: 12, column: 3 });
  assert.deepEqual(phaseFailureLocation(event, root, ['other']), { file: null, line: null, column: null });
  assert.deepEqual(phaseFailureLocation({ ...event, data: { ...event.data, file: resolve(root, '..', 'private.ts') } }, root, ['example']),
    { file: null, line: null, column: null });
  assert.equal(phaseFailureLocation({ ...event, data: { ...event.data, todo: true } }, root, ['example']), null);
  assert.equal(phaseFailureLocation({ type: 'test:pass', data: event.data }, root, ['example']), null);
});
