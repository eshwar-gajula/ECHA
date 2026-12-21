import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { test } from 'node:test';
import type { ChildProcess } from 'node:child_process';
import { codexAppServerEnvironment, probeCodexAppServer, type CodexAppServerSpawn } from '../src/codex-app-server.js';

test('Codex App Server child environment excludes ECHA and provider credentials', () => {
  const env = codexAppServerEnvironment({
    PATH: 'C:/Windows/System32', SystemRoot: 'C:/Windows', USERPROFILE: 'C:/Users/LocalUser', CODEX_HOME: 'C:/Users/LocalUser/.codex',
    ECHA_API_TOKEN: 'never-pass', ECHA_OPENAI_API_KEY: 'never-pass', OPENAI_API_KEY: 'never-pass', OMNIROUTE_API_KEY: 'never-pass'
  });

  assert.deepEqual(env, { PATH: 'C:/Windows/System32', SystemRoot: 'C:/Windows', USERPROFILE: 'C:/Users/LocalUser', CODEX_HOME: 'C:/Users/LocalUser/.codex' });
});

test('Codex App Server probe initializes stdio and exits without starting a thread or turn', async () => {
  const process = new EventEmitter() as EventEmitter & { stdin: PassThrough; stdout: PassThrough; kill: () => boolean };
  process.stdin = new PassThrough();
  process.stdout = new PassThrough();
  process.kill = () => { queueMicrotask(() => process.emit('close', 1, null)); return true; };
  let input = '';
  let initializeCount = 0;
  let turnCount = 0;
  process.stdin.on('data', chunk => {
    input += String(chunk);
    for (;;) {
      const newline = input.indexOf('\n');
      if (newline < 0) break;
      const message = JSON.parse(input.slice(0, newline)) as { id?: number; jsonrpc?: string; method: string };
      input = input.slice(newline + 1);
      if (message.method === 'initialize') {
        initializeCount++;
        assert.equal(message.jsonrpc, undefined, 'The initialize packet follows the generated App Server wire schema.');
        process.stdout.write(`${JSON.stringify({ id: message.id, result: { serverInfo: { name: 'codex', version: '0.174.0-alpha.17' } } })}\n`);
      } else if (message.method === 'initialized') {
        setImmediate(() => process.emit('close', 0, null));
      } else if (message.method === 'thread/start' || message.method === 'turn/start') turnCount++;
    }
  });
  const spawnProcess: CodexAppServerSpawn = (_command, args, options) => {
    assert.deepEqual(args, ['app-server', '--stdio']);
    assert.equal(options.shell, false);
    assert.equal(options.env.ECHA_API_TOKEN, undefined);
    assert.equal(options.env.OPENAI_API_KEY, undefined);
    return process as unknown as ChildProcess;
  };

  const result = await probeCodexAppServer({ spawnProcess, timeoutMs: 1_000 });
  assert.deepEqual(result, { available: true, version: '0.174.0-alpha.17', transport: 'stdio', inferenceStarted: false });
  assert.equal(initializeCount, 1);
  assert.equal(turnCount, 0);
});

test('Codex App Server probe returns immediately when already cancelled', async () => {
  const controller = new AbortController();
  controller.abort();
  let spawned = false;
  const spawnProcess: CodexAppServerSpawn = () => { spawned = true; throw new Error('must not spawn'); };
  const result = await probeCodexAppServer({ signal: controller.signal, spawnProcess });
  assert.equal(result.available, false);
  assert.equal(result.reason, 'CANCELLED');
  assert.equal(spawned, false);
});

test('Codex App Server probe reports launch, malformed-protocol and timeout failures safely', async () => {
  const missingProcess: CodexAppServerSpawn = () => { throw Object.assign(new Error('missing'), { code: 'ENOENT' }); };
  assert.deepEqual(await probeCodexAppServer({ spawnProcess: missingProcess }), {
    available: false, reason: 'CODEX_NOT_FOUND', transport: 'stdio', inferenceStarted: false
  });

  const malformed = fakeChild();
  malformed.stdout.write('{broken-json}\n');
  const malformedResult = await probeCodexAppServer({ spawnProcess: () => malformed, timeoutMs: 1_000 });
  assert.equal(malformedResult.available, false);
  assert.equal(malformedResult.reason, 'PROTOCOL_INVALID');

  const unresponsive = fakeChild();
  let killed = false;
  unresponsive.kill = () => { killed = true; queueMicrotask(() => unresponsive.emit('close', 1, null)); return true; };
  const timeoutResult = await probeCodexAppServer({ spawnProcess: () => unresponsive, timeoutMs: 250 });
  assert.equal(timeoutResult.available, false);
  assert.equal(timeoutResult.reason, 'INITIALIZE_TIMEOUT');
  assert.equal(killed, true);
});

test('Codex App Server probe cancels and terminates an in-flight initialize handshake', async () => {
  const controller = new AbortController();
  const child = fakeChild();
  let killed = false;
  child.kill = () => { killed = true; queueMicrotask(() => child.emit('close', 1, null)); return true; };
  const pending = probeCodexAppServer({ signal: controller.signal, spawnProcess: () => child, timeoutMs: 1_000 });
  controller.abort();
  const result = await pending;
  assert.equal(result.available, false);
  assert.equal(result.reason, 'CANCELLED');
  assert.equal(killed, true);
});

function fakeChild() {
  const child = new EventEmitter() as EventEmitter & { stdin: PassThrough; stdout: PassThrough; kill: () => boolean };
  child.stdin = new PassThrough();
  child.stdout = new PassThrough();
  child.kill = () => { queueMicrotask(() => child.emit('close', 1, null)); return true; };
  return child;
}
