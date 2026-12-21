import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { runBoundedCommand } from '../src/terminal.js';
import { terminalJobExecutable } from '../src/terminal-pty.js';

const helper = terminalJobExecutable();
const skip = process.platform !== 'win32' || !helper ? 'Native Windows job helper is unavailable' : false;

test('native job mode preserves output and command exit status', { skip }, async () => {
  const root = mkdtempSync(join(tmpdir(), 'echa-job-exit-'));
  const script = 'process.stdout.write("job-output");process.stderr.write("job-error");process.exit(7)';
  try {
    const result = await runBoundedCommand({ root, commands: { node: { executable: process.execPath,
      allowedArgs: args => args.length === 2 && args[0] === '-e' && args[1] === script } } },
    { command: 'node', args: ['-e', script] }, new AbortController().signal);
    assert.equal(result.exitCode, 7);
    assert.equal(result.stdout, 'job-output'); assert.equal(result.stderr, 'job-error');
    assert.equal(result.terminationUncertain, false);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('cancelling a native job closes its descendants before they can complete', { skip, timeout: 15_000 }, async () => {
  const root = mkdtempSync(join(tmpdir(), 'echa-job-cancel-'));
  const ready = join(root, 'ready'), marker = join(root, 'completed');
  const descendant = `require('node:fs').writeFileSync(${JSON.stringify(ready)},'ready');setTimeout(()=>require('node:fs').writeFileSync(${JSON.stringify(marker)},'escaped'),1500)`;
  const script = `require('node:child_process').spawn(process.execPath,['-e',${JSON.stringify(descendant)}],{stdio:'inherit'});setInterval(()=>{},1000)`;
  const controller = new AbortController();
  try {
    const resultPromise = runBoundedCommand({ root, timeoutMs: 10000, commands: { node: { executable: process.execPath,
      allowedArgs: args => args.length === 2 && args[0] === '-e' && args[1] === script } } },
    { command: 'node', args: ['-e', script] }, controller.signal);
    const deadline = Date.now() + 7000;
    while (!existsSync(ready) && Date.now() < deadline) await delay(25);
    assert.ok(existsSync(ready), 'descendant started');
    controller.abort();
    const result = await resultPromise;
    assert.equal(result.cancelled, true);
    await delay(1750);
    assert.equal(existsSync(marker), false, 'descendant cannot outlive the job');
  } finally { controller.abort(); rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); }
});
