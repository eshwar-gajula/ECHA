import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { test } from 'node:test';
import { terminateOwnedChild } from '../src/owned-child-cleanup.js';

test('owned child termination waits for close and releases process streams', async () => {
  const child = spawn(process.execPath, ['-e', 'process.stdout.write("ready"); setInterval(() => {}, 1000)'], { stdio: 'pipe' });
  try {
    await once(child.stdout, 'data', { signal: AbortSignal.timeout(5000) });
    assert.equal(await terminateOwnedChild(child), true);
    assert.ok(child.exitCode !== null || child.signalCode !== null);
    assert.equal(child.stdout.destroyed, true);
  } finally { child.kill(); }
});

test('inherited output handles cannot keep cleanup pending indefinitely', async () => {
  const child = spawn(process.execPath, ['-e', `
    const {spawn} = require('node:child_process');
    const grandchild = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 1000)'], {stdio: ['ignore', 'inherit', 'inherit'], windowsHide: true});
    grandchild.unref();
  `], { stdio: 'pipe', windowsHide: true });
  try {
    await once(child, 'exit', { signal: AbortSignal.timeout(5000) });
    assert.equal(await terminateOwnedChild(child, 30), false);
    assert.equal(child.stdout.destroyed, true);
  } finally { child.kill(); }
});

test('cleanup rejects invalid deadlines', () => {
  const child = spawn(process.execPath, ['-e', ''], { stdio: 'pipe' });
  try { assert.throws(() => terminateOwnedChild(child, 0), /INVALID_CHILD_CLEANUP_TIMEOUT/u); }
  finally { child.kill(); }
});
