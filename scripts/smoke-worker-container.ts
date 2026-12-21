import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { once } from 'node:events';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';
import { createApi } from '../src/api.js';
import { startRemoteWorkerGateway } from '../src/remote-worker-gateway.js';
import { RemoteWorkers } from '../src/remote-workers.js';
import { computeRemoteNumericStats } from '../src/remote-numeric-stats.js';
import { startWorkerSmokeFaultProxy } from './worker-smoke-fault-proxy.js';
import { Store } from '../src/storage.js';

// Requires a locally built image and OpenSSL. Only the randomly named container is removed.
const execute = promisify(execFile);
const docker = async (...args: string[]) => (await execute('docker', args, {
  timeout: 30_000, maxBuffer: 128_000, windowsHide: true
})).stdout.trim();
const openssl = process.env.ECHA_TEST_OPENSSL ?? 'openssl';
const directory = await mkdtemp(join(tmpdir(), 'echa-worker-container-'));
const container = 'echa-smoke-' + randomBytes(12).toString('hex');
const containers: string[] = [];
const store = new Store(':memory:');
const api = createApi(store, randomBytes(32).toString('hex'));
let gateway: Awaited<ReturnType<typeof startRemoteWorkerGateway>> | undefined;
let proxy: Awaited<ReturnType<typeof startWorkerSmokeFaultProxy>> | undefined;
let stage = 'image inspection';
try {
  const image = await docker('image', 'inspect', '--format', '{{.Id}}', process.env.ECHA_TEST_WORKER_IMAGE ?? 'echa-text-worker:local');
  assert.match(image, /^sha256:[a-f0-9]{64}$/u);
  stage = 'ephemeral TLS setup';
  const key = join(directory, 'key.pem'), cert = join(directory, 'cert.pem'), secretFile = join(directory, 'token');
  await execute(openssl, ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', key, '-out', cert,
    '-days', '1', '-subj', '/CN=host.docker.internal', '-addext', 'subjectAltName=DNS:host.docker.internal'],
  { timeout: 30_000, maxBuffer: 128_000, windowsHide: true });
  // Docker Desktop reaches the host via host.docker.internal. The gateway exposes only worker routes.
  gateway = await startRemoteWorkerGateway(api, { host: '0.0.0.0', port: 0, certificatePath: cert, privateKeyPath: key });
  if (!gateway.listening) await once(gateway, 'listening');
  const address = gateway.address();
  assert.ok(address && typeof address !== 'string');
  proxy = await startWorkerSmokeFaultProxy(cert, key, address.port);
  const proxyAddress = proxy.server.address();
  assert.ok(proxyAddress && typeof proxyAddress !== 'string');
  const workers = new RemoteWorkers(store);
  const project = store.createProject('Container smoke');
  for (const capability of ['text-summary', 'numeric-stats'] as const) {
    proxy.reset();
    const name = container + '-' + capability;
    const tokenPath = secretFile + '-' + capability;
    const worker = workers.register(project.id, 'Ephemeral smoke', 120, 20000, capability);
    await writeFile(tokenPath, worker.token, { mode: 0o600 });
    const input = capability === 'text-summary' ? 'The first synthetic sentence. The second synthetic sentence.' : '[1,2,3]';
    const job = workers.enqueue(project.id, input, 'container-' + capability, capability);
    stage = capability + ' container startup';
    containers.push(name);
    await docker('run', '-d', '--name', name, '--read-only', '--cap-drop', 'ALL',
      '--security-opt', 'no-new-privileges:true', '--user', '1000:1000', '--pids-limit', '64',
      '--memory', '256m', '--cpus', '1',
      '--mount', `type=bind,source=${tokenPath},target=/run/secrets/echa_worker_token,readonly`,
      '--mount', `type=bind,source=${cert},target=/run/certs/worker-ca.pem,readonly`,
      '-e', 'NODE_EXTRA_CA_CERTS=/run/certs/worker-ca.pem', '-e', `ECHA_WORKER_CAPABILITY=${capability}`,
      '-e', `ECHA_WORKER_ENDPOINT=https://host.docker.internal:${proxyAddress.port}`, image);
    stage = capability + ' TLS claim and completion';
    const deadline = Date.now() + 45_000;
    let complete = false;
    while (Date.now() < deadline) {
      const row = workers.jobs(project.id).find(item => item.id === job.id);
      if (row?.state === 'completed' && proxy.evidence().complete.attempts >= 2) {
        assert.equal(row.result, capability === 'text-summary' ? input : computeRemoteNumericStats(input));
        const evidence = proxy.evidence();
        assert.equal(evidence.claim.attempts, 2);
        assert.equal(evidence.complete.attempts, 2);
        assert.ok(evidence.claim.sameRequest && evidence.claim.sameResponse, 'Claim recovery must return the same live lease');
        assert.ok(evidence.complete.sameRequest && evidence.complete.sameResponse, 'Completion recovery must reuse the identical receipt');
        complete = true;
        break;
      }
      const running = await docker('inspect', '--format', '{{.State.Running}}', name);
      if (running !== 'true') throw new Error('CONTAINER_EXITED');
      await delay(500);
    }
    if (!complete) throw new Error('WORKER_DEADLINE');
    stage = capability + ' credential revocation';
    workers.revoke(project.id, worker.id);
    const revokeDeadline = Date.now() + 15_000;
    let exitCode: string | undefined;
    while (Date.now() < revokeDeadline) {
      const state = await docker('inspect', '--format', '{{.State.Running}} {{.State.ExitCode}}', name);
      if (state.startsWith('false ')) { exitCode = state.slice(6); break; }
      await delay(500);
    }
    assert.equal(exitCode, '1', 'Revoked worker must exit after rejection');
  }
  if (process.env.ECHA_TEST_WORKER_CRASH === '1') {
    // Kill a real worker after the gateway leases a job. Do not shorten the
    // lease or modify SQLite: exercise the actual expiry and review boundary.
    stage = 'crash recovery setup';
    const crashed = workers.register(project.id, 'Crash fixture', 120, 20000, 'numeric-stats');
    const replacement = workers.register(project.id, 'Replacement fixture', 120, 20000, 'numeric-stats');
    const crashJob = workers.enqueue(project.id, '[4,5,6]', 'container-crash', 'numeric-stats');
    async function launchWorker(suffix: string, token: string) {
      const name = container + '-' + suffix, tokenPath = secretFile + '-' + suffix;
      await writeFile(tokenPath, token, { mode: 0o600 });
      containers.push(name);
      await docker('run', '-d', '--name', name, '--read-only', '--cap-drop', 'ALL',
        '--security-opt', 'no-new-privileges:true', '--user', '1000:1000', '--pids-limit', '64',
        '--memory', '256m', '--cpus', '1',
        '--mount', `type=bind,source=${tokenPath},target=/run/secrets/echa_worker_token,readonly`,
        '--mount', `type=bind,source=${cert},target=/run/certs/worker-ca.pem,readonly`,
        '-e', 'NODE_EXTRA_CA_CERTS=/run/certs/worker-ca.pem', '-e', 'ECHA_WORKER_CAPABILITY=numeric-stats',
        '-e', `ECHA_WORKER_ENDPOINT=https://host.docker.internal:${proxyAddress!.port}`, image);
      return name;
    }
    async function waitForJobState(id: string, state: string, timeout: number) {
      const deadline = Date.now() + timeout;
      while (Date.now() < deadline) {
        workers.reconcileExpired();
        const row = workers.jobs(project.id).find(item => item.id === id);
        if (row?.state === state) return row;
        await delay(250);
      }
      throw new Error('JOB_STATE_DEADLINE');
    }
    proxy.reset(true);
    const interrupted = await launchWorker('crash', crashed.token);
    await waitForJobState(crashJob.id, 'leased', 20_000);
    stage = 'worker crash and natural lease expiry';
    await docker('kill', interrupted);
    const reviewed = await waitForJobState(crashJob.id, 'review', 40_000);
    assert.equal(reviewed.result, null, 'A crashed job must not publish a result');
    assert.equal(workers.claim(replacement.token), null, 'Expired work must not be automatically reassigned');
    workers.revoke(project.id, crashed.id);
    assert.throws(() => workers.claim(crashed.token), /WORKER_UNAUTHORIZED/u);
    stage = 'reviewed retry on replacement worker';
    const retry = workers.retryReviewed(project.id, crashJob.id);
    assert.equal(workers.retryReviewed(project.id, crashJob.id).id, retry.id, 'Review retries must be idempotent');
    proxy.reset();
    await launchWorker('replacement', replacement.token);
    const completed = await waitForJobState(retry.id, 'completed', 25_000);
    assert.equal(completed.result, computeRemoteNumericStats('[4,5,6]'));
    workers.revoke(project.id, replacement.id);
  }
  console.log('Container smoke passed: real image, verified TLS, text and numeric claims, lost-response recovery, and revocation.' +
    (process.env.ECHA_TEST_WORKER_CRASH === '1' ? ' Crash, natural expiry, review and replacement also passed.' : ''));
} catch {
  // Do not print subprocess errors, URLs, file contents or credentials.
  console.error('Container smoke failed during ' + stage + '. Check Docker Desktop networking, image and OpenSSL availability.');
  process.exitCode = 1;
} finally {
  for (const name of containers) {
    try { await docker('rm', '-f', name); } catch { console.error('Container cleanup failed for ' + name + '.'); process.exitCode = 1; }
  }
  if (proxy) await new Promise<void>(resolve => proxy!.server.close(() => resolve()));
  if (gateway) await new Promise<void>(resolve => gateway!.close(() => resolve()));
  await api.dispose(); store.close();
  await rm(directory, { recursive: true, force: true });
}
