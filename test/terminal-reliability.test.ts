import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { runBoundedCommand, terminalOutcome } from '../src/terminal.js';
import { Store } from '../src/storage.js';

test('bounded command reports timeout and cancellation without treating either as success', async () => {
  const root = mkdtempSync(join(tmpdir(), 'echa-terminal-reliability-'));
  const policy = { root, commands: { node: { executable: process.execPath, allowedArgs: (args: readonly string[]) => args.length === 2 && args[0] === '-e' } },
    timeoutMs: 250, outputBytes: 1024 };
  try {
    const timeout = await runBoundedCommand(policy, { command: 'node', args: ['-e', 'setInterval(()=>{},1000)'] }, new AbortController().signal);
    assert.equal(timeout.timedOut, true);
    assert.equal(timeout.cancelled, false);
    assert.ok(timeout.durationMs < 5000);
    const controller = new AbortController();
    const work = runBoundedCommand({ ...policy, timeoutMs: 5000 },
      { command: 'node', args: ['-e', 'setInterval(()=>{},1000)'] }, controller.signal);
    await delay(150); controller.abort();
    const cancelled = await work;
    assert.equal(cancelled.cancelled, true);
    assert.equal(cancelled.timedOut, false);
    assert.ok(cancelled.durationMs < 5000);
  } finally { rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); }
});

test('uncertain termination takes precedence and persists without terminal output', () => {
  const store = new Store(':memory:');
  try {
    const project = store.createProject('Terminal safety');
    const result = { exitCode: 0, signal: null, stdout: 'private output', stderr: 'private error', durationMs: 12,
      timedOut: true, cancelled: true, outputTruncated: true, terminationUncertain: true };
    assert.equal(terminalOutcome(result), 'uncertain');
    assert.equal(terminalOutcome({ ...result, terminationUncertain: false }), 'cancelled');
    assert.equal(terminalOutcome({ ...result, terminationUncertain: false, cancelled: false }), 'timed-out');
    assert.equal(terminalOutcome({ ...result, terminationUncertain: false, cancelled: false, timedOut: false }), 'output-capped');
    assert.equal(terminalOutcome({ ...result, terminationUncertain: false, cancelled: false, timedOut: false, outputTruncated: false }), 'succeeded');
    store.recordTerminalRun(project.id, 'node-version', result);
    const event = store.events(project.id, 0).find(item => item.type === 'terminal.completed');
    assert.ok(event);
    assert.deepEqual(event.payload, { command: 'node-version', exitCode: 0, durationMs: 12, timedOut: true,
      cancelled: true, outputTruncated: true, terminationUncertain: true, outcome: 'uncertain' });
  } finally { store.close(); }
});

test('a descendant holding inherited pipes cannot keep command completion pending indefinitely', async () => {
  const root = mkdtempSync(join(tmpdir(), 'echa-terminal-pipe-'));
  // The fixture descendant exits on its own, including if tree termination fails.
  const script = 'const child=require("node:child_process").spawn(process.execPath,["-e","process.send(1);setTimeout(()=>{},4500)"],{stdio:["ignore","inherit","inherit","ipc"]});child.once("message",()=>{child.disconnect();child.unref()});';
  const policy = { root, commands: { node: { executable: process.execPath, allowedArgs: (args: readonly string[]) => args.length === 2 && args[0] === '-e' } },
    timeoutMs: 300, outputBytes: 1024 };
  try {
    const result = await runBoundedCommand(policy, { command: 'node', args: ['-e', script] }, new AbortController().signal);
    // Windows may close the direct child's pipe handles before the grandchild
    // inherits them. Both normal exit and bounded timeout are valid then.
    assert.ok(result.timedOut || result.exitCode === 0);
    assert.ok(result.durationMs < 4400, 'Watchdog must bound inherited-pipe waits');
    if (process.platform !== 'win32') assert.equal(result.timedOut, true);
  } finally { rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); }
});
