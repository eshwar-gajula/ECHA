import assert from 'node:assert/strict';
import test from 'node:test';
import { createLocalSpeechModelFetch } from '../src/voice/local-model-fetch';

const origin = 'http://127.0.0.1:1234';
const basePath = '/v1/system/voice/models/example/';
const revision = 'abc123';
const token = 'test-token-'.repeat(4);

function fixture(currentToken: string | null = token) {
  const calls: Array<{ input: RequestInfo | URL; init?: RequestInit }> = [];
  const fetcher: typeof fetch = async (input, init) => { calls.push({ input, ...(init ? { init } : {}) }); return new Response('model'); };
  return { calls, fetcher: createLocalSpeechModelFetch({ origin, basePath, revision, assets: ['config.json', 'onnx/model.onnx'],
    token: () => currentToken, fetch: fetcher }) };
}

test('model fetch pins assets, scopes credentials and forbids redirects', async () => {
  const { calls, fetcher } = fixture();
  await fetcher(`${basePath}config.json`, { headers: { 'x-test': 'yes' }, redirect: 'follow' });
  assert.equal(String(calls[0]?.input), `${origin}${basePath}${revision}/config.json`);
  assert.equal(new Headers(calls[0]?.init?.headers).get('authorization'), `Bearer ${token}`);
  assert.equal(new Headers(calls[0]?.init?.headers).get('x-test'), 'yes');
  assert.equal(calls[0]?.init?.redirect, 'error');
  assert.equal(calls[0]?.init?.credentials, 'same-origin');
  await fetcher(`${origin}${basePath}${revision}/onnx/model.onnx`);
  assert.equal(String(calls[1]?.input), `${origin}${basePath}${revision}/onnx/model.onnx`);
});

test('model fetch denies external, unrecognized, mutable and non-GET requests before network access', async () => {
  const { calls, fetcher } = fixture();
  for (const url of ['https://example.com/config.json', '//example.com/config.json', `${basePath}other/config.json`,
    `${basePath}${revision}/private.key`, `${basePath}config.json?x=1`, `${basePath}config.json#fragment`,
    `${basePath}../config.json`, `http://user@127.0.0.1:1234${basePath}config.json`])
    await assert.rejects(fetcher(url), /VOICE_MODEL_REQUEST_DENIED/u);
  await assert.rejects(fetcher(`${basePath}config.json`, { method: 'POST' }), /VOICE_MODEL_REQUEST_DENIED/u);
  await assert.rejects(fixture(null).fetcher(`${basePath}config.json`), /VOICE_MODEL_REQUEST_DENIED/u);
  assert.equal(calls.length, 0);
});

test('rewritten Request preserves cancellation and caller headers', async () => {
  const { calls, fetcher } = fixture();
  const controller = new AbortController();
  await fetcher(new Request(`${origin}${basePath}config.json`, { signal: controller.signal, headers: { 'x-test': 'request' } }),
    { headers: { 'x-extra': 'init' } });
  const request = calls[0]?.input;
  assert.ok(request instanceof Request);
  assert.equal(request.url, `${origin}${basePath}${revision}/config.json`);
  const headers = new Headers(calls[0]?.init?.headers);
  assert.equal(headers.get('x-test'), 'request'); assert.equal(headers.get('x-extra'), 'init');
  controller.abort(); assert.equal(request.signal.aborted, true);
});
