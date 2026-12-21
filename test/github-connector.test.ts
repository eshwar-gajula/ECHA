import assert from 'node:assert/strict';
import { test } from 'node:test';
import { GitHubConnector } from '../src/github-connector.js';
import { createGitHubConnectorApi } from '../src/github-connector-api.js';
import { Store } from '../src/storage.js';
import { createApi } from '../src/api.js';

const repository = { id: 1, full_name: 'example/repo', private: true, archived: false, default_branch: 'main',
  updated_at: '2026-12-15T12:00:00Z', html_url: 'https://untrusted.invalid/secret', token: 'discarded' };
const json = (data: unknown, headers: Record<string, string> = {}, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json', ...headers } });
function allowCloud(store: Store, projectId: string) {
  const current = store.getProjectPrivacyPolicy(projectId)!;
  assert.ok(store.setProjectPrivacyPolicy(projectId, current.revision, 'cloud-assisted'));
}

test('mounted GitHub connector requires gateway authentication and checks project existence', async () => {
  const store = new Store(':memory:');
  const project = store.createProject('Project');
  const token = 'gateway-test-token-'.repeat(3);
  const api = createApi(store, token);
  const path = `/v1/projects/${project.id}/connectors/github`;
  try {
    assert.equal((await api.request(path)).status, 401);
    const response = await api.request(path, { headers: { authorization: `Bearer ${token}` } });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'private, no-store');
    assert.equal((await response.json() as { connected: boolean }).connected, false);
    assert.equal((await api.request('/v1/projects/missing/connectors/github', { headers: { authorization: `Bearer ${token}` } })).status, 404);
  } finally { api.dispose(); store.close(); }
});

test('GitHub connector requires explicit project connection, scopes pages and excludes raw response fields', async () => {
  const store = new Store(':memory:');
  const project = store.createProject('Project'), other = store.createProject('Other');
  allowCloud(store, project.id);
  allowCloud(store, other.id);
  const calls: Array<{ url: string; options: RequestInit }> = [];
  const fetcher: typeof fetch = async (url, options) => {
    calls.push({ url: String(url), options: options! });
    return new URL(String(url)).pathname === '/user' ? json({ login: 'example', secret: 'discarded' }) :
      json([repository], { link: '<https://api.github.com/user/repos?per_page=50&page=2>; rel="next"' });
  };
  const connector = new GitHubConnector(store, { ECHA_GITHUB_TOKEN: 'fixture_token_123456789' }, fetcher);
  const api = createGitHubConnectorApi(store, connector);
  const base = `/v1/projects/${project.id}/connectors/github`;
  try {
    assert.deepEqual(await (await api.app.request(base)).json(), { configured: true, connected: false, privacy: 'cloud-assisted' });
    assert.equal((await api.app.request(base + '/repositories')).status, 403);
    assert.equal(calls.length, 0);
    assert.equal((await api.app.request(base + '/connect', { method: 'POST', body: JSON.stringify({ token: 'never accepted' }) })).status, 400);
    const connected = await api.app.request(base + '/connect', { method: 'POST', body: '{}' });
    assert.deepEqual(await connected.json(), { configured: true, connected: true, login: 'example', privacy: 'cloud-assisted' });
    assert.equal((await api.app.request(`/v1/projects/${other.id}/connectors/github/repositories`)).status, 403);
    assert.equal((await api.app.request(base + '/repositories?page=1&page=2')).status, 400);
    const response = await api.app.request(base + '/repositories');
    const data = await response.json() as { repositories: unknown[]; nextPage: number };
    assert.deepEqual(data.repositories, [{ id: 1, fullName: 'example/repo', private: true, archived: false, defaultBranch: 'main',
      url: 'https://github.com/example/repo', updatedAt: '2026-12-15T12:00:00Z' }]);
    assert.equal(data.nextPage, 2);
    assert.equal(calls.length, 2);
    assert.equal(calls[1]?.options.redirect, 'error');
    assert.equal(new URL(calls[1]!.url).origin, 'https://api.github.com');
    assert.deepEqual(await (await api.app.request(base, { method: 'DELETE' })).json(), { disconnected: true });
    assert.equal((await api.app.request(base + '/repositories')).status, 403);
  } finally { api.dispose(); store.close(); }
});

test('rate limits, changed credentials and untrusted pagination cannot trigger extra requests', async () => {
  const store = new Store(':memory:');
  const project = store.createProject('Project');
  allowCloud(store, project.id);
  let time = 1_000_000, calls = 0;
  const env = { ECHA_GITHUB_TOKEN: 'fixture_token_123456789' };
  const fetcher: typeof fetch = async url => {
    calls++;
    if (new URL(String(url)).pathname === '/user') return json({ login: 'example' });
    if (calls === 2) return json({ message: 'secondary rate limit' }, {}, 403);
    return json([repository], { link: '<https://evil.invalid/user/repos?page=2>; rel="next"' });
  };
  const connector = new GitHubConnector(store, env, fetcher, () => time);
  try {
    await connector.connect(project.id, new AbortController().signal);
    await assert.rejects(connector.repositories(project.id, 1, new AbortController().signal), /RATE_LIMITED/u);
    await assert.rejects(connector.repositories(project.id, 1, new AbortController().signal), /RATE_LIMITED/u);
    assert.equal(calls, 2);
    time += 60_000;
    assert.equal((await connector.repositories(project.id, 1, new AbortController().signal)).nextPage, null);
    env.ECHA_GITHUB_TOKEN = 'changed_token_123456789';
    await assert.rejects(connector.repositories(project.id, 1, new AbortController().signal), /NOT_CONNECTED/u);
    assert.equal(calls, 3);
    assert.equal(connector.status(project.id).connected, false);
  } finally { connector.dispose(); store.close(); }
});

test('disconnect cancels pending connections and requests without exposing error details', async () => {
  const store = new Store(':memory:');
  const project = store.createProject('Project');
  allowCloud(store, project.id);
  let started: (() => void) | undefined;
  const ready = new Promise<void>(resolve => { started = resolve; });
  const fetcher: typeof fetch = async (_url, options) => {
    started?.();
    return new Promise((_resolve, reject) => {
      options!.signal!.addEventListener('abort', () => reject(new Error('sensitive transport detail')), { once: true });
    });
  };
  const connector = new GitHubConnector(store, { ECHA_GITHUB_TOKEN: 'fixture_token_123456789' }, fetcher);
  try {
    const connecting = connector.connect(project.id, new AbortController().signal);
    await ready;
    connector.disconnect(project.id);
    await assert.rejects(connecting, /^Error: GITHUB_DISCONNECTED$/u);
    assert.equal(connector.status(project.id).connected, false);
  } finally { connector.dispose(); store.close(); }
});

test('local-only policy denies all external requests and synchronously cancels active work on restriction', async () => {
  const store = new Store(':memory:');
  const project = store.createProject('Private project');
  const initial = store.getProjectPrivacyPolicy(project.id)!;
  assert.ok(store.setProjectPrivacyPolicy(project.id, initial.revision, 'local-only'));
  const env = { ECHA_GITHUB_TOKEN: 'fixture_token_123456789' };
  let calls = 0, started: (() => void) | undefined;
  const ready = new Promise<void>(resolve => { started = resolve; });
  const fetcher: typeof fetch = async (url, options) => {
    calls++;
    if (new URL(String(url)).pathname === '/user') return json({ login: 'example' });
    started?.();
    return new Promise((_resolve, reject) => options!.signal!.addEventListener('abort', () => reject(Error('transport cancelled')), { once: true }));
  };
  const connector = new GitHubConnector(store, env, fetcher);
  try {
    const signal = new AbortController().signal;
    await assert.rejects(connector.connect(project.id, signal), /LOCAL_ONLY/u);
    await assert.rejects(connector.repositories(project.id, 1, signal), /LOCAL_ONLY/u);
    assert.equal(calls, 0);
    allowCloud(store, project.id);
    await connector.connect(project.id, signal);
    const pending = connector.repositories(project.id, 1, signal);
    await ready;
    const policy = store.getProjectPrivacyPolicy(project.id)!;
    assert.ok(store.setProjectPrivacyPolicy(project.id, policy.revision, 'local-only'));
    connector.enforceProjectPrivacy(project.id);
    await assert.rejects(pending, /DISCONNECTED/u);
    assert.deepEqual(connector.status(project.id), { configured: true, connected: false, privacy: 'local-only' });
    await assert.rejects(connector.connect(project.id, signal), /LOCAL_ONLY/u);
    assert.equal(calls, 2);
  } finally { connector.dispose(); store.close(); }
});

test('credential rotation invalidates connected status before any further GitHub request', async () => {
  const store = new Store(':memory:');
  const project = store.createProject('Project');
  allowCloud(store, project.id);
  const env = { ECHA_GITHUB_TOKEN: 'fixture_token_123456789' };
  let calls = 0;
  const connector = new GitHubConnector(store, env, async () => { calls++; return json({ login: 'example' }); });
  try {
    await connector.connect(project.id, new AbortController().signal);
    env.ECHA_GITHUB_TOKEN = 'rotated_token_123456789';
    assert.equal(connector.status(project.id).connected, false);
    await assert.rejects(connector.repositories(project.id, 1, new AbortController().signal), /NOT_CONNECTED/u);
    assert.equal(calls, 1);
  } finally { connector.dispose(); store.close(); }
});

test('mounted privacy update cancels a pending GitHub request and blocks reconnect', async () => {
  const store = new Store(':memory:');
  const project = store.createProject('Project');
  const token = 'gateway-test-token-'.repeat(3);
  const oldFetch = globalThis.fetch, oldToken = process.env.ECHA_GITHUB_TOKEN;
  process.env.ECHA_GITHUB_TOKEN = 'fixture_token_123456789';
  let calls = 0, started: (() => void) | undefined;
  const ready = new Promise<void>(resolve => { started = resolve; });
  globalThis.fetch = async (input, options) => {
    calls++;
    if (new URL(String(input)).pathname === '/user') return json({ login: 'example' });
    started?.();
    return new Promise((_resolve, reject) => options!.signal!.addEventListener('abort', () => reject(Error('cancelled')), { once: true }));
  };
  const api = createApi(store, token);
  const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
  const base = `/v1/projects/${project.id}/connectors/github`;
  const privacy = `/v1/projects/${project.id}/privacy`;
  try {
    const connected = await api.request(base + '/connect', { method: 'POST', headers, body: '{}' });
    assert.equal(connected.status, 200);
    const pending = api.request(base + '/repositories', { headers });
    await ready;
    const policy = store.getProjectPrivacyPolicy(project.id)!;
    const updated = await api.request(privacy, { method: 'PUT', headers, body: JSON.stringify({ revision: policy.revision, privacy: 'local-only' }) });
    assert.equal(updated.status, 200);
    assert.notEqual((await pending).status, 200);
    assert.deepEqual(await (await api.request(base, { headers })).json(), { configured: true, connected: false, privacy: 'local-only' });
    assert.equal((await api.request(base + '/connect', { method: 'POST', headers, body: '{}' })).status, 403);
    assert.equal(calls, 2);
  } finally {
    api.dispose(); store.close(); globalThis.fetch = oldFetch;
    if (oldToken === undefined) delete process.env.ECHA_GITHUB_TOKEN;
    else process.env.ECHA_GITHUB_TOKEN = oldToken;
  }
});
