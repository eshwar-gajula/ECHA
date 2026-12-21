import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { request as httpRequest } from 'node:http';
import { test } from 'node:test';
import { Hono } from 'hono';
import { serve } from '@hono/node-server';
import { createOpenAIRealtimeApi, realtimeConfig } from '../src/openai-realtime.js';
import { Store } from '../src/storage.js';
import { RealtimeIssuanceBudget } from '../src/realtime-issuance-budget.js';

const key = randomBytes(32).toString('hex');
const config = () => ({ apiKey: key, model: 'gpt-realtime' });
const secret = 'ek_' + randomBytes(16).toString('hex');
const headers = { 'x-echa-voice-consent': 'live-audio-to-openai' };
function consent(store: Store, projectId: string) {
  const policy = store.getProjectPrivacyPolicy(projectId)!;
  if (policy.privacy === 'cloud-assisted') store.setProjectPrivacyPolicy(projectId, policy.revision, 'local-only');
  store.setProjectPrivacyPolicy(projectId, store.getProjectPrivacyPolicy(projectId)!.revision, 'cloud-assisted');
}

test('realtime is opt-in, project scoped and returns only a short-lived credential', async () => {
  assert.equal(realtimeConfig({}), undefined);
  assert.equal(realtimeConfig({ ECHA_OPENAI_API_KEY: key, ECHA_OPENAI_REALTIME_MODEL: '../model' }), undefined);
  assert.equal(realtimeConfig({ ECHA_OPENAI_API_KEY: key, ECHA_OPENAI_REALTIME_MODEL: 'gpt-realtime',
    ECHA_OPENAI_REALTIME_TRANSCRIPTION_MODEL: 'unknown' })?.transcription, undefined);
  const store = new Store(':memory:');
  try {
    const project = store.createProject('Voice'), privateProject = store.createProject('Private');
    consent(store, project.id);
    store.setProjectPrivacyPolicy(privateProject.id, 0, 'local-only');
    let calls = 0;
    const fetcher: typeof fetch = async (input, init) => {
      calls++; assert.equal(String(input), 'https://api.openai.com/v1/realtime/client_secrets');
      assert.equal(new Headers(init?.headers).get('authorization'), `Bearer ${key}`);
      assert.equal(new Headers(init?.headers).get('openai-safety-identifier'), project.id);
      assert.deepEqual(JSON.parse(String(init?.body)), { session: { type: 'realtime', model: 'gpt-realtime', tools: [], audio: {
        input: { turn_detection: { type: 'server_vad', threshold: 0.5, prefix_padding_ms: 300, silence_duration_ms: 500,
          create_response: true, interrupt_response: true } }, output: { voice: 'marin' } } } });
      return Response.json({ value: secret, expires_at: Math.floor(Date.now() / 1000) + 60, extra: 'discard' });
    };
    const app = new Hono().route('/', createOpenAIRealtimeApi(store, { config, fetcher }));
    const base = `/v1/projects/${project.id}/realtime`;
    assert.equal((await app.request(`${base}/session`, { method: 'POST' })).status, 403);
    assert.deepEqual(await (await app.request(`${base}/status`)).json(), { available: true, reason: 'ready', model: 'gpt-realtime' });
    assert.equal((await app.request(`/v1/projects/${privateProject.id}/realtime/session`, { method: 'POST' })).status, 403);
    assert.equal((await app.request(`${base}/session?model=other`, { method: 'POST', headers })).status, 400);
    assert.equal((await app.request(`${base}/session`, { method: 'POST', headers, body: '{}' })).status, 400);
    const response = await app.request(`${base}/session`, { method: 'POST', headers });
    assert.equal(response.status, 200); assert.equal(response.headers.get('cache-control'), 'private, no-store');
    const data = await response.json() as Record<string, unknown>;
    assert.deepEqual(Object.keys(data).sort(), ['expiresAt', 'model', 'value']);
    assert.equal(data.value, secret); assert.equal(calls, 1);
  } finally { store.close(); }
});

test('optional input transcription is disclosed and sent only in a consented session', async () => {
  const store = new Store(':memory:');
  try {
    const project = store.createProject('Transcription'); let payload: unknown;
    const fetcher: typeof fetch = async (_url, init) => {
      payload = JSON.parse(String(init?.body));
      return Response.json({ value: secret, expires_at: Math.floor(Date.now() / 1000) + 60 });
    };
    const app = new Hono().route('/', createOpenAIRealtimeApi(store, {
      config: () => ({ ...config(), transcription: 'gpt-transcribe' }), fetcher
    }));
    const base = `/v1/projects/${project.id}/realtime`;
    assert.deepEqual(await (await app.request(`${base}/status`)).json(),
      { available: true, reason: 'ready', model: 'gpt-realtime', transcription: true });
    assert.equal((await app.request(`${base}/session`, { method: 'POST' })).status, 403);
    assert.equal(payload, undefined);
    assert.equal((await app.request(`${base}/session`, { method: 'POST', headers })).status, 403);
    assert.equal((await app.request(`${base}/session`, { method: 'POST',
      headers: { ...headers, 'x-echa-transcription-consent': 'cloud-transcription' } })).status, 200);
    assert.deepEqual(payload, { session: { type: 'realtime', model: 'gpt-realtime', tools: [],
      audio: { input: { turn_detection: { type: 'server_vad', threshold: 0.5, prefix_padding_ms: 300,
        silence_duration_ms: 500, create_response: true, interrupt_response: true },
        transcription: { model: 'gpt-transcribe' } }, output: { voice: 'marin' } } } });
  } finally { store.close(); }
});

test('realtime rejects malformed provider credentials and consent revoked during issuance', async () => {
  const store = new Store(':memory:');
  try {
    const project = store.createProject('Voice');
    consent(store, project.id);
    let revoke = false;
    const fetcher: typeof fetch = async () => {
      if (revoke) store.setProjectPrivacyPolicy(project.id, store.getProjectPrivacyPolicy(project.id)!.revision, 'local-only');
      return Response.json({ value: revoke ? secret : key, expires_at: Math.floor(Date.now() / 1000) + 60 });
    };
    const app = new Hono().route('/', createOpenAIRealtimeApi(store, { config, fetcher }));
    const request = () => app.request(`/v1/projects/${project.id}/realtime/session`, { method: 'POST', headers });
    const invalid = await request(); assert.equal(invalid.status, 502);
    assert.deepEqual(await invalid.json(), { error: 'REALTIME_PROVIDER_UNAVAILABLE' });
    revoke = true; assert.equal((await request()).status, 403);
  } finally { store.close(); }
});

test('realtime accepts an empty POST over the Node HTTP adapter and rejects streamed content', async () => {
  const store = new Store(':memory:');
  const project = store.createProject('HTTP voice');
  consent(store, project.id);
  const fetcher: typeof fetch = async () => Response.json({ value: secret, expires_at: Math.floor(Date.now() / 1000) + 60 });
  const app = new Hono().route('/', createOpenAIRealtimeApi(store, { config, fetcher }));
  const server = serve({ fetch: app.fetch, port: 0, hostname: '127.0.0.1' });
  try {
    await new Promise<void>(resolve => server.listening ? resolve() : server.once('listening', resolve));
    const address = server.address();
    assert.ok(address && typeof address === 'object');
    const url = `http://127.0.0.1:${address.port}/v1/projects/${project.id}/realtime/session`;
    assert.equal((await fetch(url, { method: 'POST', headers })).status, 200);
    const body = new ReadableStream({ start(controller) { controller.enqueue(new TextEncoder().encode('{}')); controller.close(); } });
    const request = { method: 'POST', headers, body, duplex: 'half' } as RequestInit;
    assert.equal((await fetch(url, request)).status, 400);
  } finally {
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    store.close();
  }
});

test('realtime does not contact the provider when consent changes while an empty HTTP body is pending', async () => {
  const store = new Store(':memory:');
  const project = store.createProject('Pending voice consent');
  consent(store, project.id);
  let observed!: () => void, calls = 0;
  const policyRead = new Promise<void>(resolve => { observed = resolve; });
  const originalPolicy = store.getProjectPrivacyPolicy.bind(store);
  store.getProjectPrivacyPolicy = id => { const policy = originalPolicy(id); observed(); return policy; };
  const fetcher: typeof fetch = async () => { calls++; return Response.json({ value: secret, expires_at: Math.floor(Date.now() / 1000) + 60 }); };
  const app = new Hono().route('/', createOpenAIRealtimeApi(store, { config, fetcher }));
  const server = serve({ fetch: app.fetch, port: 0, hostname: '127.0.0.1' });
  let request: ReturnType<typeof httpRequest> | undefined;
  try {
    await new Promise<void>(resolve => server.listening ? resolve() : server.once('listening', resolve));
    const address = server.address(); assert.ok(address && typeof address === 'object');
    request = httpRequest(`http://127.0.0.1:${address.port}/v1/projects/${project.id}/realtime/session`,
      { method: 'POST', headers: { ...headers, 'transfer-encoding': 'chunked' } });
    const responsePromise = new Promise<{ status: number | undefined; body: string }>((resolve, reject) => {
      request!.once('error', reject);
      request!.once('response', response => {
        let body = '';
        response.setEncoding('utf8');
        response.on('data', chunk => { body += chunk; });
        response.once('error', reject);
        response.once('end', () => resolve({ status: response.statusCode, body }));
      });
    });
    void responsePromise.catch(() => {});
    request.flushHeaders();
    await Promise.race([policyRead, new Promise<never>((_, reject) => {
      const timer = setTimeout(() => reject(new Error('POLICY_READ_TIMEOUT')), 1500); timer.unref();
    })]);
    store.setProjectPrivacyPolicy(project.id, originalPolicy(project.id)!.revision, 'local-only');
    request.end();
    const response = await responsePromise;
    assert.equal(response.status, 403);
    assert.deepEqual(JSON.parse(response.body), { error: 'PROJECT_PRIVACY_RESTRICTED' });
    assert.equal(calls, 0);
  } finally {
    request?.destroy();
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    store.close();
  }
});

test('realtime gateway limits credential issuance before contacting the provider', async () => {
  const store = new Store(':memory:');
  try {
    const project = store.createProject('Budget'); let calls = 0;
    const fetcher: typeof fetch = async () => { calls++; return Response.json({ value: secret, expires_at: Math.floor(Date.now() / 1000) + 60 }); };
    const app = new Hono().route('/', createOpenAIRealtimeApi(store, { config, fetcher,
      budget: new RealtimeIssuanceBudget(() => 1_000, 60_000, 1, 2, 1) }));
    const request = () => app.request(`/v1/projects/${project.id}/realtime/session`, { method: 'POST', headers });
    assert.equal((await request()).status, 200);
    const limited = await request(); assert.equal(limited.status, 429);
    assert.equal(limited.headers.get('retry-after'), '60'); assert.equal(calls, 1);
  } finally { store.close(); }
});
