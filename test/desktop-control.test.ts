import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PassThrough } from 'node:stream';
import { watchDesktopControl } from '../src/desktop-control.js';

test('desktop control accepts one quit request and ignores other input', async () => {
  const input = new PassThrough();
  let calls = 0;
  watchDesktopControl(input, () => calls++);
  input.write('not a command');
  assert.equal(calls, 0);
  input.write('Q');
  input.end('Q');
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(calls, 1);
});

test('desktop control shuts down when its owner closes the pipe', async () => {
  const input = new PassThrough();
  let calls = 0;
  watchDesktopControl(input, () => calls++);
  input.end();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(calls, 1);
});

test('disposing the desktop control removes its listeners', async () => {
  const input = new PassThrough();
  let calls = 0;
  const dispose = watchDesktopControl(input, () => calls++);
  dispose();
  input.end('Q');
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(calls, 0);
});
