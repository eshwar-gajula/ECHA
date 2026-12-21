import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { request } from 'node:https';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createApi } from '../src/api.js';
import { remoteGatewayConfig, startRemoteWorkerGateway } from '../src/remote-worker-gateway.js';
import { RemoteGatewayRateLimit } from '../src/remote-gateway-rate-limit.js';
import { runRemoteWorker } from '../src/remote-worker-client.js';
import { RemoteWorkers } from '../src/remote-workers.js';
import { Store } from '../src/storage.js';

test('gateway is opt-in and rejects incomplete or unsafe listener configuration', () => {
  assert.equal(remoteGatewayConfig({}), undefined);
  assert.throws(() => remoteGatewayConfig({ ECHA_WORKER_GATEWAY_ENABLED: '1' }), /INVALID_WORKER_GATEWAY_CONFIG/u);
  assert.throws(() => remoteGatewayConfig({ ECHA_WORKER_GATEWAY_ENABLED: '1', ECHA_WORKER_TLS_CERT: 'cert',
    ECHA_WORKER_TLS_KEY: 'key', ECHA_WORKER_GATEWAY_HOST: 'example.com' }), /INVALID_WORKER_GATEWAY_CONFIG/u);
});

const openssl = process.env.ECHA_TEST_OPENSSL ?? 'openssl';
let available = false;
try { execFileSync(openssl, ['version'], { stdio: 'ignore' }); available = true; } catch { /* Optional test dependency. */ }
test('real TLS gateway exposes worker endpoints only and verifies the server certificate', { skip: !available }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'echa-worker-tls-'));
  const key = join(dir, 'key.pem'), cert = join(dir, 'cert.pem');
  const store = new Store(':memory:'), app = createApi(store, randomBytes(32).toString('hex'));
  let server: Awaited<ReturnType<typeof startRemoteWorkerGateway>> | undefined;
  try {
    execFileSync(openssl, ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', key, '-out', cert,
      '-days', '1', '-subj', '/CN=127.0.0.1', '-addext', 'subjectAltName=IP:127.0.0.1'], { stdio: 'ignore' });
    const admission = new RemoteGatewayRateLimit(() => 0, { peerBurst: 10, peerPerSecond: 1, globalBurst: 20,
      globalPerSecond: 1, maxPeers: 10, idleMs: 60_000 });
    server = await startRemoteWorkerGateway(app, { host: '127.0.0.1', port: 0, certificatePath: cert, privateKeyPath: key }, admission);
    assert.equal(server.maxConnections, 128);
    assert.ok('maxRequestsPerSocket' in server && server.maxRequestsPerSocket === 100);
    assert.ok('headersTimeout' in server && server.headersTimeout === 10_000);
    assert.ok('requestTimeout' in server && server.requestTimeout === 15_000);
    assert.ok('maxHeaderSize' in server && server.maxHeaderSize === 8192);
    assert.ok('keepAliveTimeout' in server && server.keepAliveTimeout === 5000);
    if (!server.listening) await once(server, 'listening');
    const address = server.address();
    assert.ok(address && typeof address !== 'string');
    const send = (path: string, token = '') => new Promise<number>((resolve, reject) => {
      const req = request({ hostname: '127.0.0.1', port: address.port, path, method: 'POST', ca: readFileSync(cert),
        headers: { authorization: 'Bearer ' + token } }, res => { res.resume(); res.once('end', () => resolve(res.statusCode ?? 0)); });
      req.once('error', reject); req.end();
    });
    const project = store.createProject('TLS');
    const workers = new RemoteWorkers(store), worker = workers.register(project.id, 'TLS worker', 60);
    assert.equal(await send('/worker/v1/claim', worker.token), 200);
    assert.equal(await send('/worker/v1/claim', 'invalid'), 401);
    assert.equal(await send('/v1/projects', worker.token), 404);
    assert.equal(await send('/health'), 404);
    const job = workers.enqueue(project.id, 'First sentence. Second sentence.', 'tls-job');
    const tlsFetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = new URL(String(input));
      return await new Promise<Response>((resolve, reject) => {
        const req = request(url, { method: init?.method, headers: init?.headers as Record<string, string>,
          ca: readFileSync(cert), signal: init?.signal ?? undefined }, res => {
          const chunks: Buffer[] = [];
          res.on('data', (chunk: Buffer) => chunks.push(chunk));
          res.on('end', () => resolve(new Response(Buffer.concat(chunks), { status: res.statusCode })));
        });
        req.once('error', reject);
        req.end(init?.body as string | undefined);
      });
    }) as typeof fetch;
    await runRemoteWorker('https://127.0.0.1:' + address.port, worker.token, new AbortController().signal, tlsFetch, true);
    const completed = workers.jobs(project.id).find(item => (item as { id: string }).id === job.id) as { state: string; result: string };
    assert.equal(completed.state, 'completed');
    assert.equal(completed.result, 'First sentence. Second sentence.');
    const failedJob = workers.enqueue(project.id, 'A report for review.', 'tls-failure');
    const claimResponse = await tlsFetch('https://127.0.0.1:' + address.port + '/worker/v1/claim', {
      method: 'POST', headers: { authorization: `Bearer ${worker.token}`, 'content-type': 'application/json' }, body: '{}'
    });
    const claimed = (await claimResponse.json() as { job: { id: string; lease: string } }).job;
    assert.equal(claimed.id, failedJob.id);
    const abandoned = await tlsFetch('https://127.0.0.1:' + address.port + `/worker/v1/jobs/${claimed.id}/abandon`, {
      method: 'POST', headers: { authorization: `Bearer ${worker.token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ lease: claimed.lease })
    });
    assert.equal(abandoned.status, 200);
    assert.deepEqual(await abandoned.json(), { id: failedJob.id, state: 'review' });
    while (admission.admit('127.0.0.1')) { /* exhaust the transport peer bucket */ }
    const limited = await new Promise<{ status: number; retry: string | undefined }>((resolve, reject) => {
      const req = request({ hostname: '127.0.0.1', port: address.port, path: '/worker/v1/claim', method: 'POST',
        ca: readFileSync(cert), headers: { 'x-forwarded-for': '192.0.2.1' } }, res => {
        res.resume(); res.once('end', () => resolve({ status: res.statusCode ?? 0, retry: res.headers['retry-after'] }));
      });
      req.once('error', reject); req.end();
    });
    assert.deepEqual(limited, { status: 429, retry: '1' });
  } finally {
    if (server) await new Promise<void>(resolve => server!.close(() => resolve()));
    app.dispose(); store.close(); rmSync(dir, { recursive: true, force: true });
  }
});
