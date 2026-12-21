import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { TerminalSessions } from '../src/terminal-sessions.js';
import { terminalPtyExecutable } from '../src/terminal-pty.js';

test('Windows ConPTY supports authorized input and resize with bounded cleanup', {
  skip: process.platform !== 'win32' || !terminalPtyExecutable(), timeout: 20_000
}, async () => {
  const root = mkdtempSync(join(tmpdir(), 'echa-pty-'));
  const manager = new TerminalSessions({ root, transport: 'conpty', timeoutMs: 10_000, outputBytes: 16_384,
    commands: { node: { executable: process.execPath, allowedArgs: args => args.length === 2 && args[0] === '-e' &&
      args[1] === "process.stdin.once('data', d => { console.log('PTY-RECEIVED:' + d.toString().trim()); process.exit(0) })" } } });
  try {
    await assert.rejects(manager.start({ command: 'node', args: ['-e', 'unauthorized'] }), /COMMAND_DENIED/u);
    const session = await manager.start({ command: 'node', args: ['-e',
      "process.stdin.once('data', d => { console.log('PTY-RECEIVED:' + d.toString().trim()); process.exit(0) })"] });
    assert.equal(session.transport, 'conpty');
    assert.throws(() => manager.resize(session.id, 1, 24), /INVALID_TERMINAL_SIZE/u);
    manager.resize(session.id, 100, 30);
    manager.write(session.id, 'hello\r');
    let snapshot = manager.get(session.id);
    for (let i = 0; i < 100 && snapshot.state === 'running'; i++) {
      await new Promise(resolve => setTimeout(resolve, 100));
      snapshot = manager.get(session.id);
    }
    assert.equal(snapshot.state, 'exited', JSON.stringify(snapshot.events));
    assert.equal(snapshot.exitCode, 0);
    assert.match(snapshot.events.map(event => event.text).join(''), /PTY-RECEIVED:hello/u);
  } finally {
    manager.dispose();
    // Windows may retain the ConPTY job's working directory briefly after process termination.
    await rm(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
  }
});

test('ConPTY helper cancellation terminates the hosted process tree', {
  skip: process.platform !== 'win32' || !terminalPtyExecutable(), timeout: 20_000
}, async () => {
  const root = mkdtempSync(join(tmpdir(), 'echa-pty-stop-'));
  const script = 'setInterval(() => {}, 1000)';
  const manager = new TerminalSessions({ root, transport: 'conpty', timeoutMs: 10_000,
    commands: { node: { executable: process.execPath, allowedArgs: args => args[0] === '-e' && args[1] === script } } });
  try {
    const session = await manager.start({ command: 'node', args: ['-e', script] });
    manager.stop(session.id);
    for (let i = 0; i < 100 && manager.get(session.id).state === 'running'; i++) await new Promise(resolve => setTimeout(resolve, 100));
    assert.notEqual(manager.get(session.id).state, 'running');
  } finally {
    manager.dispose();
    await rm(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
  }
});

test('ConPTY child receives only the permitted environment and preserves Unicode output', {
  skip: process.platform !== 'win32' || !terminalPtyExecutable(), timeout: 20_000
}, async () => {
  const root = mkdtempSync(join(tmpdir(), 'echa-pty-env-'));
  const previous = process.env.ECHA_PTY_TEST_SECRET;
  process.env.ECHA_PTY_TEST_SECRET = 'private-fixture';
  const script = "console.log('UNICODE:🌍 café'); console.log('SECRET:' + String(process.env.ECHA_PTY_TEST_SECRET))";
  const manager = new TerminalSessions({ root, transport: 'conpty', timeoutMs: 10_000,
    commands: { node: { executable: process.execPath, allowedArgs: args => args.length === 2 && args[0] === '-e' && args[1] === script } } });
  try {
    const session = await manager.start({ command: 'node', args: ['-e', script] });
    let snapshot = manager.get(session.id);
    for (let i = 0; i < 100 && snapshot.state === 'running'; i++) {
      await new Promise(resolve => setTimeout(resolve, 100));
      snapshot = manager.get(session.id);
    }
    const output = snapshot.events.map(event => event.text).join('');
    assert.equal(snapshot.exitCode, 0);
    assert.match(output, /UNICODE:🌍 café/u);
    assert.match(output, /SECRET:undefined/u);
    assert.doesNotMatch(output, /private-fixture/u);
  } finally {
    manager.dispose(); rmSync(root, { recursive: true, force: true });
    if (previous === undefined) delete process.env.ECHA_PTY_TEST_SECRET; else process.env.ECHA_PTY_TEST_SECRET = previous;
  }
});
