import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { copyFile, mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { request } from 'node:https';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';
import { createApi } from '../src/api.js';
import { ModelRegistry } from '../src/models.js';
import { startRemoteWorkerGateway } from '../src/remote-worker-gateway.js';
import { RemoteWorkers } from '../src/remote-workers.js';
import { Store } from '../src/storage.js';

// Requires Docker, OpenSSL and locally available nginx:1.28-alpine and echa-text-worker:local images.
// The worker image supplies Node for a TCP relay into the container network namespace.
const exec = promisify(execFile);
const docker = async (...args: string[]) => (await exec('docker', args, { timeout: 60_000, maxBuffer: 1_000_000 })).stdout.trim();
const openssl = process.env.ECHA_TEST_OPENSSL ?? 'openssl';
const directory = await mkdtemp(join(tmpdir(), 'echa-nginx-smoke-'));
const containers: string[] = [];
let store: Store | undefined, app: ReturnType<typeof createApi> | undefined;
let gateway: Awaited<ReturnType<typeof startRemoteWorkerGateway>> | undefined, failure: unknown;
try {
  await docker('info', '--format', '{{.ServerVersion}}');
  await docker('image', 'inspect', 'nginx:1.28-alpine');
  await docker('image', 'inspect', 'echa-text-worker:local');
  async function certificate(name: string, san: string) {
    const key = join(directory, `${name}-key.pem`), cert = join(directory, `${name}-cert.pem`);
    await exec(openssl, ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', key, '-out', cert,
      '-days', '1', '-subj', `/CN=${name}`, '-addext', `subjectAltName=${san}`], { timeout: 30_000 });
    return { key, cert };
  }
  const upstream = await certificate('upstream', 'DNS:localhost');
  const publicTls = await certificate('public', 'DNS:localhost,IP:127.0.0.1');
  const wrong = await certificate('untrusted', 'DNS:localhost');
  const nginxTls = join(directory, 'nginx-tls');
  await mkdir(nginxTls);
  await copyFile(publicTls.cert, join(nginxTls, 'public-chain.pem'));
  await copyFile(publicTls.key, join(nginxTls, 'public-key.pem'));
  await copyFile(upstream.cert, join(nginxTls, 'upstream-ca.pem'));
  store = new Store(join(directory, 'store.db'));
  const project = store.createProject('TLS proxy fixture');
  const policy = store.getProjectPrivacyPolicy(project.id)!;
  store.setProjectPrivacyPolicy(project.id, policy.revision, 'cloud-assisted');
  const workers = new RemoteWorkers(store), worker = workers.register(project.id, 'TLS fixture', 3600);
  const job = workers.enqueue(project.id, 'First sentence. Second sentence.', 'nginx-fixture');
  app = createApi(store, randomBytes(32).toString('hex'), new ModelRegistry([]));
  gateway = await startRemoteWorkerGateway(app, { host: '127.0.0.1', port: 0,
    certificatePath: upstream.cert, privateKeyPath: upstream.key });
  if (!gateway.listening) await once(gateway, 'listening');
  const address = gateway.address(); assert.ok(address && typeof address !== 'string');
  const config = join(process.cwd(), 'infra', 'gateway', 'nginx.conf');
  const nginx = await docker('run', '--detach', '--publish', '127.0.0.1::8443',
    '--mount', `type=bind,source=${nginxTls},target=/etc/echa-gateway/tls,readonly`,
    '--mount', `type=bind,source=${config},target=/etc/nginx/nginx.conf,readonly`,
    '--entrypoint', 'nginx', 'nginx:1.28-alpine', '-g', 'daemon off;');
  assert.match(nginx, /^[0-9a-f]{64}$/u); containers.push(nginx);
  const relayCode = `const net=require('node:net');net.createServer(s=>{const u=net.connect(${address.port},'host.docker.internal');s.pipe(u);u.pipe(s);s.on('error',()=>u.destroy());u.on('error',()=>s.destroy());}).listen(8767,'127.0.0.1');`;
  const relay = await docker('run', '--detach', '--network', `container:${nginx}`, '--entrypoint', 'node',
    'echa-text-worker:local', '-e', relayCode);
  assert.match(relay, /^[0-9a-f]{64}$/u); containers.push(relay);
  await docker('exec', nginx, 'nginx', '-t');
  const binding = await docker('port', nginx, '8443/tcp');
  const match = /^127\.0\.0\.1:(\d+)$/u.exec(binding); assert.ok(match, 'Expected loopback-only port');
  let port = Number(match[1]);
  const ca = await readFile(publicTls.cert);
  async function send(path: string, method: string, body?: unknown, token?: string) {
    return await new Promise<{ status: number; body: string }>((resolve, reject) => {
      const req = request({ host: '127.0.0.1', port, path, method, ca, servername: 'localhost',
        headers: { ...(token ? { authorization: `Bearer ${token}` } : {}),
          ...(body === undefined ? {} : { 'content-type': 'application/json' }) }, timeout: 5000 }, res => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.once('end', () => resolve({ status: res.statusCode ?? 0, body: Buffer.concat(chunks).toString('utf8') }));
      });
      req.once('timeout', () => req.destroy(new Error('HTTPS timeout')));
      req.once('error', reject); req.end(body === undefined ? undefined : JSON.stringify(body));
    });
  }
  async function waitForStatus(status: number) {
    let lastStatus = 0;
    for (let i = 0; i < 40; i++) {
      try {
        lastStatus = (await send('/worker/v1/claim', 'POST', {})).status;
        if (lastStatus === status) return;
      } catch { /* Startup or reload. */ }
      await delay(250);
    }
    throw new Error(`Gateway did not return expected status ${status} (last ${lastStatus})`);
  }
  await waitForStatus(401);
  for (const path of ['/v1/projects', '/health', '/worker/v1/claim/extra', '/worker/v1/jobs/invalid/complete']) {
    assert.equal((await send(path, 'POST', {})).status, 404, path);
  }
  assert.equal((await send('/worker/v1/claim', 'GET')).status, 404);
  const claim = await send('/worker/v1/claim', 'POST', {}, worker.token);
  assert.equal(claim.status, 200);
  const claimed = JSON.parse(claim.body) as { job: { id: string; lease: string } };
  assert.equal(claimed.job.id, job.id);
  const jobPath = `/worker/v1/jobs/${job.id}`;
  assert.equal((await send(jobPath + '/heartbeat', 'POST', { lease: claimed.job.lease }, worker.token)).status, 200);
  assert.equal((await send(jobPath + '/complete', 'POST', { lease: claimed.job.lease, result: 'First sentence.' }, worker.token)).status, 200);
  // Exercise the proxy's body limit before the request can reach the owner API.
  assert.equal((await send('/worker/v1/claim', 'POST', { padding: 'x'.repeat(65_537) }, worker.token)).status, 413);
  const abandonedJob = workers.enqueue(project.id, 'A second synthetic report.', 'nginx-abandon');
  const secondClaim = await send('/worker/v1/claim', 'POST', {}, worker.token);
  assert.equal(secondClaim.status, 200);
  const second = JSON.parse(secondClaim.body) as { job: { id: string; lease: string } };
  assert.equal(second.job.id, abandonedJob.id);
  const abandonPath = `/worker/v1/jobs/${second.job.id}/abandon`;
  const other = workers.register(project.id, 'Other TLS fixture', 3600);
  assert.notEqual((await send(abandonPath, 'POST', { lease: second.job.lease }, other.token)).status, 200);
  const abandoned = await send(abandonPath, 'POST', { lease: second.job.lease }, worker.token);
  assert.equal(abandoned.status, 200);
  assert.deepEqual(JSON.parse(abandoned.body), { id: abandonedJob.id, state: 'review' });
  assert.notEqual((await send(abandonPath, 'POST', { lease: second.job.lease }, worker.token)).status, 200);
  assert.equal(workers.jobs(project.id).find(item => item.id === abandonedJob.id)?.state, 'review');
  workers.revoke(project.id, other.id);
  assert.equal((await send('/worker/v1/claim', 'POST', {}, other.token)).status, 401);
  // Start a separate proxy with a distinct trust directory. Windows Docker
  // bind mounts and nginx reloads can retain the previous file identity.
  const untrustedTls = join(directory, 'nginx-untrusted-tls');
  await mkdir(untrustedTls);
  await copyFile(publicTls.cert, join(untrustedTls, 'public-chain.pem'));
  await copyFile(publicTls.key, join(untrustedTls, 'public-key.pem'));
  await copyFile(wrong.cert, join(untrustedTls, 'upstream-ca.pem'));
  const untrustedProxy = await docker('run', '--detach', '--publish', '127.0.0.1::8443',
    '--mount', `type=bind,source=${untrustedTls},target=/etc/echa-gateway/tls,readonly`,
    '--mount', `type=bind,source=${config},target=/etc/nginx/nginx.conf,readonly`,
    '--entrypoint', 'nginx', 'nginx:1.28-alpine', '-g', 'daemon off;');
  assert.match(untrustedProxy, /^[0-9a-f]{64}$/u); containers.push(untrustedProxy);
  const untrustedRelay = await docker('run', '--detach', '--network', `container:${untrustedProxy}`, '--entrypoint', 'node',
    'echa-text-worker:local', '-e', relayCode);
  assert.match(untrustedRelay, /^[0-9a-f]{64}$/u); containers.push(untrustedRelay);
  const untrustedBinding = await docker('port', untrustedProxy, '8443/tcp');
  const untrustedMatch = /^127\.0\.0\.1:(\d+)$/u.exec(untrustedBinding);
  assert.ok(untrustedMatch, 'Expected loopback-only untrusted port');
  port = Number(untrustedMatch[1]);
  await waitForStatus(502);
  port = Number(match[1]);
  await waitForStatus(401);
  console.log(JSON.stringify({ passed: true, nginxConfigValid: true, publicTlsVerified: true,
    workerRoutes: ['claim', 'heartbeat', 'complete', 'abandon'], ownerRoutesDenied: true, untrustedUpstreamRejected: true,
    oversizedBodyRejected: true, crossWorkerLeaseRejected: true, revokedWorkerRejected: true }));
} catch (error) { failure = error; }
finally {
  const errors: unknown[] = [];
  for (const id of containers.reverse()) try { await docker('rm', '--force', id); } catch (error) { errors.push(error); }
  if (gateway) try { const listener = gateway; await new Promise<void>((ok, fail) => listener.close(error => error ? fail(error) : ok())); } catch (error) { errors.push(error); }
  try { await app?.dispose(); } catch (error) { errors.push(error); }
  try { store?.close(); } catch (error) { errors.push(error); }
  try { await rm(directory, { recursive: true, force: true, maxRetries: 4, retryDelay: 200 }); } catch (error) { errors.push(error); }
  if (errors.length) {
    if (failure) console.warn(`Isolated cleanup reported ${errors.length} error(s).`);
    else failure = new AggregateError(errors, 'Isolated cleanup failed');
  }
}
if (failure) throw failure;
