import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { TerminalSessions } from '../src/terminal-sessions.js';

test('concurrent starts reserve capacity before filesystem validation and share the live limit', async () => {
  const root = mkdtempSync(join(tmpdir(), 'echa-session-admission-'));
  const script = 'process.stdout.write("ready\\n");setInterval(()=>{},1000)';
  const manager = new TerminalSessions({ root, timeoutMs: 10_000,
    commands: { node: { executable: process.execPath, allowedArgs: args => args.length === 2 && args[0] === '-e' && args[1] === script } } }, 2);
  const request = { command: 'node', args: ['-e', script] };
  try {
    const first = manager.start(request), second = manager.start(request);
    await assert.rejects(manager.start(request), /SESSION_LIMIT/u);
    const sessions = await Promise.all([first, second]);
    assert.notEqual(sessions[0]!.id, sessions[1]!.id);
    await assert.rejects(manager.start(request), /SESSION_LIMIT/u);
    for (let i = 0; i < 100 && sessions.some(s => !manager.get(s.id).events.some(e => e.text.includes('ready'))); i++) await delay(25);
    assert.ok(sessions.every(s => manager.get(s.id).events.some(e => e.text.includes('ready'))));
  } finally { manager.dispose(); await delay(100); rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); }
});

test('failed and aborted starts release reservations and disposal fences pending starts', async () => {
  const root = mkdtempSync(join(tmpdir(), 'echa-session-admission-failure-'));
  const manager = new TerminalSessions({ root, commands: { node: { executable: process.execPath, allowedArgs: () => true } } }, 1);
  const request = { command: 'node', args: ['-e', 'process.exit(0)'] };
  try {
    const bad = manager.start({ ...request, cwd: 'missing-directory' });
    await assert.rejects(manager.start(request), /SESSION_LIMIT/u);
    await assert.rejects(bad);
    const controller = new AbortController();
    const aborted = manager.start(request, controller.signal);
    controller.abort(new Error('cancelled during validation'));
    await assert.rejects(aborted, /cancelled during validation/u);
    const pending = manager.start(request);
    manager.dispose();
    await assert.rejects(pending, /SESSION_MANAGER_DISPOSED/u);
    await assert.rejects(manager.start(request), /SESSION_MANAGER_DISPOSED/u);
  } finally { manager.dispose(); rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); }
});
