import assert from 'node:assert/strict';
import { fork, type ChildProcess } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import test from 'node:test';
import { RemoteWorkers } from '../src/remote-workers.js';
import { Store } from '../src/storage.js';

const digest = (data: string) => createHash('sha256').update(data).digest('hex');

async function stopChild(child: ChildProcess | undefined) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  const exited = new Promise<void>(resolve => child.once('exit', () => resolve()));
  if (child.connected) child.send('stop', () => { /* Child may have exited during cleanup. */ });
  else child.kill();
  const waitForExit = async () => {
    const timer = new AbortController();
    try { return await Promise.race([exited.then(() => true), delay(3000, false, { signal: timer.signal })]); }
    finally { timer.abort(); }
  };
  const clean = await waitForExit();
  if (!clean && child.exitCode === null && child.signalCode === null) {
    child.kill();
    if (!await waitForExit()) throw new Error('OWNED_CHILD_CLEANUP_FAILED');
  }
}

test('real worker recovers committed responses across a gateway process restart without replaying work', { timeout: 60_000 }, async () => {
  const directory = await mkdtemp(join(tmpdir(), 'echa-worker-process-')), database = join(directory, 'queue.db');
  const initial = new Store(database);
  const project = initial.createProject('Process recovery'), workers = new RemoteWorkers(initial);
  const worker = workers.register(project.id, 'Recovery fixture', 120);
  const job = workers.enqueue(project.id, 'A synthetic report. A second sentence.', 'process-recovery');
  initial.close();
  const inherited = Object.fromEntries(Object.entries(process.env).filter(([name]) =>
    /^(?:PATH|SYSTEMROOT|WINDIR|TEMP|TMP|USERPROFILE|LOCALAPPDATA|APPDATA|COMSPEC)$/iu.test(name)));
  let gateway: ChildProcess | undefined, client: ChildProcess | undefined, port = 0;
  let claimHash: string | undefined, completionHash: string | undefined, claimAttempts = 0, completionAttempts = 0;
  let sameClaim = true, sameCompletion = true, restarted = false;
  const startGateway = async () => {
    const child = fork(resolve('test/fixtures/remote-recovery-gateway.ts'), [], { execArgv: ['--import', 'tsx'],
      env: { ...inherited, ECHA_TEST_DB: database }, stdio: ['ignore', 'ignore', 'ignore', 'ipc'], windowsHide: true });
    gateway = child;
    const address = await new Promise<number>((resolvePort, reject) => {
      const timer = setTimeout(() => reject(new Error('GATEWAY_START_TIMEOUT')), 15_000);
      child.once('message', message => {
        clearTimeout(timer);
        if (!message || typeof message !== 'object' || !('port' in message) || !Number.isInteger(message.port)) reject(new Error('INVALID_GATEWAY_ADDRESS'));
        else resolvePort(Number(message.port));
      });
      child.once('exit', () => { clearTimeout(timer); reject(new Error('GATEWAY_EXITED')); });
      child.once('error', () => { clearTimeout(timer); reject(new Error('GATEWAY_START_FAILED')); });
    });
    port = address;
  };
  const proxy = createServer(async (incoming, outgoing) => {
    try {
      if (incoming.method !== 'POST' || !/^\/worker\/v1\/(?:claim|jobs\/[0-9a-f-]{36}\/(?:heartbeat|complete|abandon))$/u.test(incoming.url ?? '')) {
        outgoing.writeHead(404).end(); return;
      }
      const chunks: Buffer[] = []; let size = 0;
      for await (const chunk of incoming) {
        const buffer = Buffer.from(chunk as Uint8Array); size += buffer.length;
        if (size > 128_000) throw new Error('BODY_LIMIT');
        chunks.push(buffer);
      }
      const body = Buffer.concat(chunks).toString('utf8');
      const response = await fetch(`http://127.0.0.1:${port}${incoming.url}`, { method: 'POST', redirect: 'error',
        headers: { authorization: incoming.headers.authorization ?? '', 'content-type': 'application/json' }, body,
        signal: AbortSignal.timeout(10_000) });
      const data = await response.text();
      if (response.ok && incoming.url === '/worker/v1/claim' && JSON.parse(data).job) {
        claimAttempts++; const hash = digest(body); claimHash ??= hash; sameClaim &&= hash === claimHash;
        if (claimAttempts === 1) { outgoing.destroy(); return; }
      }
      if (response.ok && incoming.url?.endsWith('/complete')) {
        completionAttempts++; const hash = digest(body); completionHash ??= hash; sameCompletion &&= hash === completionHash;
        if (completionAttempts === 1) {
          await stopChild(gateway); await startGateway(); restarted = true;
          outgoing.destroy(); return;
        }
      }
      outgoing.writeHead(response.status, { 'content-type': 'application/json' }).end(data);
    } catch { if (!outgoing.destroyed) outgoing.writeHead(502).end(); }
  });
  try {
    await startGateway();
    await new Promise<void>((resolveListen, reject) => { proxy.once('error', reject); proxy.listen(0, '127.0.0.1', resolveListen); });
    const address = proxy.address(); assert.ok(address && typeof address !== 'string');
    client = fork(resolve('src/remote-worker-main.ts'), [], { execArgv: ['--import', 'tsx'], windowsHide: true,
      env: { ...inherited, ECHA_WORKER_ENDPOINT: `http://127.0.0.1:${address.port}`, ECHA_WORKER_TOKEN: worker.token },
      stdio: ['ignore', 'ignore', 'ignore', 'ipc'] });
    let completed = false;
    const deadline = Date.now() + 40_000;
    while (Date.now() < deadline) {
      if (client.exitCode !== null) throw new Error('WORKER_EXITED');
      const reader = new Store(database);
      try { completed = new RemoteWorkers(reader).jobs(project.id).some(item => item.id === job.id && item.state === 'completed'); }
      finally { reader.close(); }
      if (completed && completionAttempts >= 2) break;
      await delay(200);
    }
    assert.ok(completed && restarted && sameClaim && sameCompletion);
    assert.equal(claimAttempts, 2); assert.equal(completionAttempts, 2);
    const final = new Store(database);
    try {
      assert.equal(final.events(project.id).filter(event => event.type === 'remote.leased').length, 1);
      assert.equal(final.events(project.id).filter(event => event.type === 'remote.completed').length, 1);
      assert.equal(Number(final.db.prepare('SELECT COUNT(*) AS count FROM remote_completion_receipts WHERE job_id=?').get(job.id)?.count), 1);
      new RemoteWorkers(final).revoke(project.id, worker.id);
    } finally { final.close(); }
    const exitDeadline = Date.now() + 12_000;
    while (client.exitCode === null && Date.now() < exitDeadline) await delay(100);
    assert.equal(client.exitCode, 1, 'revoked worker must stop');
  } finally {
    if (client && client.exitCode === null && client.signalCode === null) {
      if (client.connected) client.disconnect();
      client.kill();
    }
    await stopChild(client); await stopChild(gateway);
    proxy.closeAllConnections();
    await new Promise<void>(resolveClose => proxy.close(() => resolveClose()));
    await rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});
