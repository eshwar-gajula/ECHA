import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { createServer, type Server } from 'node:net';
import { resolve } from 'node:path';
import { WindowsUiaSidecarTransport } from '../src/windows-uia.js';

// This probe starts only owned workers. It never invokes UI actions or logs
// capabilities, window titles, process identities, or other desktop contents.
if (process.platform !== 'win32' || !process.argv.includes('--run-owned-workers')) {
  throw new Error('Run on Windows with --run-owned-workers.');
}
const executable = resolve('native/windows-uia/target/release/echa-windows-uia.exe');
const safeEnv = Object.fromEntries(['SystemRoot', 'WINDIR', 'TEMP', 'TMP'].flatMap(key => {
  const value = process.env[key];
  return value && value.length < 4096 && !/[\0\r\n]/u.test(value) ? [[key, value]] : [];
}));

type Reply = { protocol?: number; operation?: string; error?: string; result?: unknown };
async function exercise(build: (key: string) => string, privateChannel = true): Promise<Reply> {
  const key = randomBytes(32), pipe = `\\\\.\\pipe\\echa-windows-uia-${randomBytes(24).toString('hex')}`;
  let server: Server | undefined;
  try {
    if (privateChannel) {
      let delivered = false;
      server = createServer(socket => {
        if (delivered) { socket.destroy(); return; }
        delivered = true;
        socket.on('error', () => {});
        socket.end(key);
      });
      const listener = server;
      await new Promise<void>((resolve, reject) => {
        listener.once('error', reject);
        listener.listen(pipe, resolve);
      });
    }
    const input = build(key.toString('hex'));
    return await new Promise<Reply>((resolvePromise, reject) => {
      const child = spawn(executable, [], { shell: false, windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'],
        env: { ...safeEnv, ...(privateChannel ? { ECHA_UIA_AUTH_PIPE: pipe } : {}) } });
      let output = Buffer.alloc(0), failure: Error | undefined;
      const timer = setTimeout(() => { failure = new Error('UIA_PROBE_TIMEOUT'); child.kill(); }, 10_000);
      child.on('error', error => { failure = error; });
      child.stdin.on('error', () => { /* An early rejection may close stdin. */ });
      child.stdout.on('data', (chunk: Buffer) => {
        if (output.length + chunk.length > 4096) { failure = new Error('UIA_PROBE_OUTPUT_LIMIT'); child.kill(); }
        else output = Buffer.concat([output, chunk]);
      });
      child.once('close', code => {
        clearTimeout(timer);
        if (failure || code !== 0) { reject(failure ?? new Error('UIA_PROBE_WORKER_FAILED')); return; }
        try { resolvePromise(JSON.parse(output.toString('utf8')) as Reply); }
        catch { reject(new Error('UIA_PROBE_INVALID_REPLY')); }
      });
      child.stdin.end(input);
    });
  } finally { server?.close(); key.fill(0); }
}

const request = (capability: string, extra: Record<string, unknown> = {}) => JSON.stringify({ protocol: 1, capability, operation: 'enumerate', ...extra });
const cases: Array<[string, (key: string) => string, string, boolean?]> = [
  ['missing-private-channel', key => request(key), 'AUTH_CHANNEL_UNAVAILABLE', false],
  ['forged-capability', () => request(randomBytes(32).toString('hex')), 'AUTHENTICATION_FAILED'],
  ['invalid-capability', () => request('invalid'), 'AUTHENTICATION_FAILED'],
  ['invalid-protocol', key => request(key, { protocol: 2 }), 'INVALID_REQUEST'],
  ['unknown-field', key => request(key, { unexpected: true }), 'INVALID_REQUEST'],
  ['malformed-json', () => '{', 'INVALID_REQUEST'],
  ['oversized-request', () => 'x'.repeat(8193), 'REQUEST_TOO_LARGE'],
];
for (const [name, build, error, channel] of cases) {
  const reply = await exercise(build, channel);
  assert.equal(reply.protocol, 1, name);
  assert.equal(reply.error, error, name);
  assert.equal(Object.hasOwn(reply, 'result'), false, name);
}
// Positive control uses the production transport and discards all desktop data.
const result = await new WindowsUiaSidecarTransport().enumerate(AbortSignal.timeout(8000)) as { windows?: unknown[]; truncated?: boolean };
assert.ok(Array.isArray(result.windows) && typeof result.truncated === 'boolean');
console.log(JSON.stringify({ passed: true, evidence: 'owned-native-uia-ipc', rejectionCases: cases.length, authenticatedEnumeration: true }));
