import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createRemoteEnqueueAttempts } from '../src/remote/enqueue-attempt';

function storage() {
  const values = new Map<string, string>();
  return { values, getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value); }, removeItem: (key: string) => { values.delete(key); } };
}

test('uncertain enqueue retries reuse the key after reload without storing text', async () => {
  const tab = storage(), first = createRemoteEnqueueAttempts(tab);
  const key = await first.keyFor('project-a', 'Private report');
  assert.ok(!JSON.stringify([...tab.values]).includes('Private report'));
  const restored = createRemoteEnqueueAttempts(tab);
  assert.equal(await restored.keyFor('project-a', 'Private report'), key);
  assert.notEqual(await restored.keyFor('project-b', 'Private report'), key);
  assert.notEqual(await restored.keyFor('project-a', 'Edited report'), key);
  restored.confirmed('project-a');
  assert.notEqual(await restored.keyFor('project-a', 'Private report'), key);
});

test('unavailable or malformed tab storage does not prevent an in-memory retry', async () => {
  const broken = { getItem: () => '{bad', setItem: () => { throw new Error('disabled'); }, removeItem: () => { throw new Error('disabled'); } };
  const attempts = createRemoteEnqueueAttempts(broken);
  const key = await attempts.keyFor('project', 'Text');
  assert.equal(await attempts.keyFor('project', 'Text'), key);
  attempts.confirmed('project');
  assert.notEqual(await attempts.keyFor('project', 'Text'), key);
});
