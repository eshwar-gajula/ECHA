import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { EventEmitter, once } from 'node:events';
import { PassThrough } from 'node:stream';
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
  // Handle inheritance differs between Windows and POSIX. Model the exact
  // exit-before-close state here; the preceding test exercises a real process.
  const child = Object.assign(new EventEmitter(), {
    exitCode: 0, signalCode: null, stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough(),
    kill: () => { throw new Error('An exited process must not be signalled'); },
    unref: () => { unreferenced = true; }
  });
  let unreferenced = false;
  assert.equal(await terminateOwnedChild(child as unknown as ChildProcess, 30), false);
  assert.equal(child.stdout.destroyed, true);
  assert.equal(child.stderr.destroyed, true);
  assert.equal(child.stdin.destroyed, true);
  assert.equal(unreferenced, true);
});

test('cleanup rejects invalid deadlines', () => {
  const child = spawn(process.execPath, ['-e', ''], { stdio: 'pipe' });
  try { assert.throws(() => terminateOwnedChild(child, 0), /INVALID_CHILD_CLEANUP_TIMEOUT/u); }
  finally { child.kill(); }
});
