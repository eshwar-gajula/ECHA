import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { PassThrough, Writable } from 'node:stream';
import { test } from 'node:test';
import type { ChildProcess } from 'node:child_process';
import { CodexAppServerClient } from '../src/codex-app-server-client.js';
import type { CodexAppServerSpawn } from '../src/codex-app-server.js';
import { captureWorkspaceDirectoryIdentity } from '../src/workspace-boundary.js';

type FakeChild = EventEmitter & { stdin: PassThrough; stdout: PassThrough; kill: () => boolean };

function fakeServer() {
  const child = new EventEmitter() as FakeChild;
  child.stdin = new PassThrough();
  child.stdout = new PassThrough();
  const received: Array<Record<string, unknown>> = [];
  let buffer = '';
  child.stdin.on('data', chunk => {
    buffer += String(chunk);
    for (;;) {
      const newline = buffer.indexOf('\n');
      if (newline < 0) break;
      const message = JSON.parse(buffer.slice(0, newline)) as Record<string, unknown>;
      buffer = buffer.slice(newline + 1);
      received.push(message);
      if (message.method === 'initialize') {
        child.stdout.write(JSON.stringify({ id: message.id, result: { userAgent: 'codex-test' } }) + '\n');
      } else if (message.method === 'test/echo') {
        child.stdout.write(JSON.stringify({ id: message.id, result: message.params }) + '\n');
      }
    }
  });
  child.stdin.once('finish', () => queueMicrotask(() => child.emit('close', 0, null)));
  child.kill = () => { queueMicrotask(() => child.emit('close', 1, null)); return true; };
  const spawnProcess: CodexAppServerSpawn = (_command, args, options) => {
    assert.deepEqual(args, ['app-server', '--stdio']);
    assert.equal(options.shell, false);
    assert.equal(options.env.OPENAI_API_KEY, undefined);
    return child as unknown as ChildProcess;
  };
  return { child, received, spawnProcess };
}

test('Codex App Server client uses generated JSONL request shape, correlates replies, events, and approval responses', async () => {
  const fake = fakeServer();
  const workspaceIdentity = await captureWorkspaceDirectoryIdentity(process.cwd());
  const client = await CodexAppServerClient.connect({ privacy: 'cloud-assisted', workspaceIdentity, spawnProcess: fake.spawnProcess, timeoutMs: 1_000 });
  assert.deepEqual(fake.received[0], {
    id: 1,
    method: 'initialize',
    params: { clientInfo: { name: 'echa', title: 'ECHA', version: '0.1.0' }, capabilities: { experimentalApi: false } }
  });
  assert.equal(fake.received[1]?.method, 'initialized');
  assert.equal('jsonrpc' in fake.received[0]!, false);

  const notifications: unknown[] = [];
  client.on('notification', message => notifications.push(message));
  fake.child.stdout.write(JSON.stringify({ method: 'turn/started', params: { threadId: 'thread-a', turn: { id: 'turn-a' } } }) + '\n');
  assert.deepEqual(notifications, [{ method: 'turn/started', params: { threadId: 'thread-a', turn: { id: 'turn-a' } } }]);

  let approvalId: string | number | undefined;
  const approvalRequests: Parameters<typeof client.respond>[0][] = [];
  client.on('server-request', request => {
    approvalRequests.push(request);
    approvalId = request.id;
    if (request.method === 'item/fileChange/requestApproval') {
      assert.equal(client.respond(request, { decision: 'acceptForSession' }), false, 'Session-wide approval is not permitted by the transport.');
    }
    assert.equal(client.respond(request, { decision: 'decline' }), true);
    assert.equal(client.respond(request, { decision: 'accept' }), false, 'A server request can be answered only once.');
  });
  fake.child.stdout.write(JSON.stringify({ id: 'approval-7', method: 'item/fileChange/requestApproval',
    params: { threadId: 'thread-a', turnId: 'turn-a', itemId: 'item-1', startedAtMs: Date.now() } }) + '\n');
  assert.equal(approvalId, 'approval-7');
  assert.deepEqual(fake.received.at(-1), { id: 'approval-7', result: { decision: 'decline' } });
  assert.equal(Object.isFrozen(approvalRequests[0]?.params), true);
  assert.equal(Reflect.set(approvalRequests[0]!.params, 'reason', 'mutated'), false, 'Approval evidence is immutable to listeners.');

  fake.child.stdout.write(JSON.stringify({ id: 'approval-command', method: 'item/commandExecution/requestApproval',
    params: { threadId: 'thread-a', turnId: 'turn-a', itemId: 'item-2', startedAtMs: Date.now(), kind: 'command',
      environmentId: null, command: 'git status --short', cwd: 'C:/workspace', approvalId: 'callback-1', secret: 'discard-this' } }) + '\n');
  assert.equal(approvalId, 'approval-command');
  assert.deepEqual(approvalRequests.at(-1)?.params, { threadId: 'thread-a', turnId: 'turn-a', itemId: 'item-2',
    startedAtMs: (approvalRequests.at(-1)?.params.startedAtMs), kind: 'command', environmentId: null,
    command: 'git status --short', cwd: 'C:/workspace', approvalId: 'callback-1' });
  assert.deepEqual(fake.received.at(-1), { id: 'approval-command', result: { decision: 'decline' } });

  fake.child.stdout.write(JSON.stringify({ id: 'approval-stdin', method: 'item/commandExecution/requestApproval',
    params: { threadId: 'thread-a', turnId: 'turn-a', itemId: 'item-3', startedAtMs: Date.now(), kind: 'writeStdin',
      environmentId: 'terminal-1', command: null, cwd: null } }) + '\n');
  assert.equal(approvalId, 'approval-stdin');
  assert.equal(approvalRequests.at(-1)?.params.kind, 'writeStdin');
  assert.deepEqual(fake.received.at(-1), { id: 'approval-stdin', result: { decision: 'decline' } });

  const echo = await client.request('test/echo', { taskId: 'task-a' });
  assert.deepEqual(echo, { taskId: 'task-a' });
  assert.equal('jsonrpc' in fake.received.at(-1)!, false);
  await client.close(100);
});

test('Codex App Server client bounds request waits, supports cancellation, and contains malformed JSONL', async () => {
  const fake = fakeServer();
  const workspaceIdentity = await captureWorkspaceDirectoryIdentity(process.cwd());
  const client = await CodexAppServerClient.connect({ privacy: 'cloud-assisted', workspaceIdentity, spawnProcess: fake.spawnProcess, timeoutMs: 1_000 });
  const lateResponses: unknown[] = [];
  client.on('late-response', response => lateResponses.push(response));
  let timeoutError: Error | undefined;
  try { await client.request('test/silent', {}, { timeoutMs: 100 }); }
  catch (error) { timeoutError = error as Error; }
  assert.match(timeoutError?.message ?? '', /CODEX_REQUEST_TIMEOUT/);
  assert.equal((timeoutError as Error & { outcomeUnknown?: boolean }).outcomeUnknown, true);
  const timedOutRequest = fake.received.find(message => message.method === 'test/silent');
  assert.ok(timedOutRequest);
  fake.child.stdout.write(JSON.stringify({ id: timedOutRequest.id, result: { turnId: 'late-turn' } }) + '\n');
  assert.deepEqual(lateResponses, [{ id: timedOutRequest.id, method: 'test/silent', result: { turnId: 'late-turn' } }]);

  const controller = new AbortController();
  const pending = client.request('test/silent', {}, { timeoutMs: 1_000, signal: controller.signal });
  controller.abort();
  await assert.rejects(pending, /CODEX_REQUEST_CANCELLED/);

  const protocolError = new Promise(resolve => client.once('protocol-error', resolve));
  fake.child.stdout.write('{malformed}\n');
  assert.equal(await protocolError, 'CODEX_PROTOCOL_INVALID');
  await assert.rejects(client.request('test/echo', {}, { timeoutMs: 100 }), /CODEX_PROTOCOL_INVALID/);
  await client.close(100);
});

test('Codex App Server refuses local-only execution before launching a child', async () => {
  const workspaceIdentity = await captureWorkspaceDirectoryIdentity(process.cwd());
  let spawned = false;
  await assert.rejects(CodexAppServerClient.connect({
    privacy: 'local-only', workspaceIdentity,
    spawnProcess: () => { spawned = true; throw new Error('must not spawn'); }
  }), /CODEX_REQUIRES_CLOUD_ASSISTED/);
  assert.equal(spawned, false);
});

test('Codex App Server bounds approval requests, expires stale decisions, and isolates listener failures', async () => {
  const fake = fakeServer();
  const workspaceIdentity = await captureWorkspaceDirectoryIdentity(process.cwd());
  const client = await CodexAppServerClient.connect({
    privacy: 'cloud-assisted', workspaceIdentity, spawnProcess: fake.spawnProcess, timeoutMs: 1_000, serverRequestTimeoutMs: 100
  });
  let expiredRequest: Parameters<typeof client.respond>[0] | undefined;
  client.on('server-request', request => { expiredRequest = request; });
  const params = { threadId: 'thread-a', turnId: 'turn-a', itemId: 'item-a', startedAtMs: Date.now(), secret: 'discard-this' };
  fake.child.stdout.write(JSON.stringify({ id: 'approval-expiring', method: 'item/fileChange/requestApproval', params }) + '\n');
  assert.ok(expiredRequest);
  assert.equal(expiredRequest.params.secret, undefined, 'Unknown approval fields are withheld from listeners.');
  await new Promise(resolve => setTimeout(resolve, 130));
  assert.deepEqual(fake.received.at(-1), { id: 'approval-expiring', error: { code: -32001, message: 'Approval request expired' } });
  assert.equal(client.respond(expiredRequest, { decision: 'accept' }), false, 'Expired decisions cannot be reused.');

  fake.child.stdout.write(JSON.stringify({ id: 'unsupported', method: 'item/tool/requestUserInput', params: {} }) + '\n');
  assert.deepEqual(fake.received.at(-1), { id: 'unsupported', error: { code: -32601, message: 'Unsupported server request' } });

  fake.child.stdout.write(JSON.stringify({ id: 'session-write', method: 'item/fileChange/requestApproval', params: { ...params, grantRoot: 'C:/workspace' } }) + '\n');
  assert.deepEqual(fake.received.at(-1), { id: 'session-write', error: { code: -32602, message: 'Invalid approval request' } });

  client.on('notification', () => { throw new Error('untrusted listener exception'); });
  fake.child.stdout.write(JSON.stringify({ method: 'turn/started', params: { threadId: 'thread-a' } }) + '\n');
  assert.deepEqual(await client.request('test/echo', { stillUsable: true }), { stillUsable: true });
  const duplicateError = new Promise(resolve => client.once('protocol-error', resolve));
  fake.child.stdout.write(JSON.stringify({ id: 'unsupported', method: 'item/tool/requestUserInput', params: {} }) + '\n');
  assert.equal(await duplicateError, 'CODEX_PROTOCOL_DUPLICATE_SERVER_REQUEST_ID');
  await client.close(100);
});

test('Codex App Server bounds queued protocol bytes when the child stops reading stdin', async () => {
  const workspaceIdentity = await captureWorkspaceDirectoryIdentity(process.cwd());
  const child = new EventEmitter() as EventEmitter & { stdin: Writable; stdout: PassThrough; kill: () => boolean };
  child.stdout = new PassThrough();
  let initialized = false;
  child.stdin = new Writable({ write(chunk, _encoding, callback) {
    const message = JSON.parse(String(chunk).trim()) as Record<string, unknown>;
    if (message.method === 'initialize') {
      child.stdout.write(JSON.stringify({ id: message.id, result: { userAgent: 'codex-backpressure-test' } }) + '\n');
      callback();
    } else if (message.method === 'initialized') {
      initialized = true;
      callback();
    } else if (!initialized) callback();
    // Once initialized, intentionally withhold write callbacks to model a stopped reader.
  } });
  child.kill = () => { child.stdin.destroy(); queueMicrotask(() => child.emit('close', 1, null)); return true; };
  const spawnProcess: CodexAppServerSpawn = () => child as unknown as ChildProcess;
  const client = await CodexAppServerClient.connect({ privacy: 'cloud-assisted', workspaceIdentity, spawnProcess, timeoutMs: 1_000 });
  const payload = { value: 'x'.repeat(1_100_000) };
  client.notify('test/fill', payload);
  client.notify('test/fill', payload);
  client.notify('test/fill', payload);
  assert.throws(() => client.notify('test/fill', payload), /CODEX_PROTOCOL_BACKPRESSURE/);
  await client.close(100);
});
