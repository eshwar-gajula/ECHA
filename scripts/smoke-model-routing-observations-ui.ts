import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { serve } from '@hono/node-server';
import { Value } from 'typebox/value';
import { createApi } from '../src/api.js';
import { discoverBrowserExecutable } from '../src/browser-task.js';
import { createPage, evaluate, launchIsolatedBrowser, terminateWindowsProfileProcesses } from '../src/cdp.js';
import { modelRoutingResponseSchema } from '../src/model-api-contracts.js';
import { ModelRegistry } from '../src/models.js';
import { Store } from '../src/storage.js';

// The local HTTP provider is a deterministic fixture, not production inference.
const executable = discoverBrowserExecutable(); assert.ok(executable);
for (const key of Object.keys(process.env)) if (key.toLowerCase() === 'psmodulepath') delete process.env[key];
const directory = await mkdtemp(join(tmpdir(), 'echa-routing-ui-'));
let provider: Server | undefined, store: Store | undefined, registry: ModelRegistry | undefined;
let app: ReturnType<typeof createApi> | undefined, server: ReturnType<typeof serve> | undefined;
let browser: Awaited<ReturnType<typeof launchIsolatedBrowser>> | undefined, page: Awaited<ReturnType<typeof createPage>> | undefined;
try {
  let inferenceRequests = 0;
  provider = createServer((req, res) => {
    const path = req.url ?? '', id = path.startsWith('/cloud/') ? 'cloud' : 'local';
    res.setHeader('content-type', 'application/json');
    if (req.method === 'GET' && path === `/${id}/v1/models`) {
      res.end(JSON.stringify({ data: [{ id: `${id}-model`, capabilities: ['chat'] }] })); return;
    }
    if (req.method === 'POST' && path === `/${id}/v1/chat/completions`) {
      inferenceRequests++; req.resume(); res.end(JSON.stringify({ choices: [{ message: { content: 'Fixture response' } }] })); return;
    }
    res.statusCode = 404; res.end('{}');
  });
  await new Promise<void>((ok, fail) => { provider!.once('error', fail); provider!.listen(0, '127.0.0.1', ok); });
  const providerAddress = provider.address(); assert.ok(providerAddress && typeof providerAddress !== 'string');
  const origin = `http://127.0.0.1:${providerAddress.port}`;
  const credential = randomBytes(32).toString('hex'), prompt = 'SENSITIVE SYNTHETIC PROMPT';
  registry = new ModelRegistry([{ id: 'local', kind: 'local', baseUrl: `${origin}/local/v1` },
    { id: 'cloud', kind: 'cloud-gateway', baseUrl: `${origin}/cloud/v1`, apiKey: credential }]);
  for (const id of ['local', 'cloud']) {
    for (let i = 0; i < 3; i++) await registry.chat(id === 'local' ? 'local-only' : 'cloud-assisted',
      [{ role: 'user', content: prompt }], `${id}-model`, id);
  }
  assert.equal(inferenceRequests, 6);
  store = new Store(join(directory, 'state.sqlite')); store.createProject('Routing smoke');
  const token = randomBytes(32).toString('hex');
  app = createApi(store, token, registry, resolve('web/dist'));
  const api = app; server = serve({ hostname: '127.0.0.1', port: 0, fetch: request => api.fetch(request) });
  if (!server.address()) await new Promise<void>((ok, fail) => { server!.once('listening', ok); server!.once('error', fail); });
  const address = server.address(); assert.ok(address && typeof address !== 'string');
  const base = `http://127.0.0.1:${address.port}`, endpoint = `${base}/v1/models/routing-observations`;
  const headers = { authorization: `Bearer ${token}` };
  assert.equal((await fetch(endpoint)).status, 401);
  assert.equal((await fetch(`${endpoint}?privacy=invalid`, { headers })).status, 400);
  async function observations(privacy: string) {
    const response = await fetch(`${endpoint}?privacy=${privacy}`, { headers });
    assert.equal(response.status, 200); assert.equal(response.headers.get('cache-control'), 'no-store');
    const body: unknown = await response.json(); assert.ok(Value.Check(modelRoutingResponseSchema, body));
    const serialized = JSON.stringify(body); assert.ok(!serialized.includes(credential) && !serialized.includes(prompt));
    return (body as { observations: Array<{ providerId: string; modelId: string; count: number }> }).observations;
  }
  const local = await observations('local-only'); assert.deepEqual(local.map(item => item.providerId), ['local']);
  assert.equal(local[0]?.count, 3);
  const cloud = await observations('cloud-assisted'); assert.deepEqual(new Set(cloud.map(item => item.providerId)), new Set(['local', 'cloud']));
  browser = await launchIsolatedBrowser(executable); page = await createPage(browser.client, base);
  const client = browser.client, session = page.sessionId;
  const read = <T>(expression: string) => evaluate<T>(client, session, expression);
  async function until(expression: string, label: string) {
    for (let i = 0; i < 250; i++) { if (await read<boolean>(`Boolean(${expression})`)) return; await delay(100); }
    throw new Error(`Timed out: ${label}`);
  }
  const button = (label: string) => `Array.from(document.querySelectorAll('button')).find(e => e.textContent.trim() === ${JSON.stringify(label)})`;
  const click = (label: string) => read(`${button(label)}?.click()`);
  await until("document.querySelector('#api-token')", 'unlock');
  await read("document.querySelector('#api-token').focus()"); await client.send('Input.insertText', { text: token }, session);
  await read("document.querySelector('.unlock-card button').click()");
  await until("document.querySelector('#workspace-settings')", 'settings'); await read("document.querySelector('#workspace-settings').click()");
  await until("Array.from(document.querySelectorAll('summary')).some(e => e.textContent.includes('Recent model routing measurements'))", 'routing details');
  await read("Array.from(document.querySelectorAll('summary')).find(e => e.textContent.includes('Recent model routing measurements')).click()");
  await click('Load measurements');
  const list = "document.querySelector('[aria-label=\"Routing measurements\"]')";
  await until(`${list}?.textContent.includes('local-model')`, 'local observations');
  assert.equal(await read(`${list}.textContent.includes('cloud-model')`), false);
  await click('Refresh measurements'); await until(`${button('Refresh measurements')} && !${button('Refresh measurements')}.disabled`, 'refresh');
  await click('Cloud assisted'); await until(button('Allow cloud processing'), 'cloud consent'); await click('Allow cloud processing');
  await until("Array.from(document.querySelectorAll('summary')).some(e => e.textContent.includes('Recent model routing measurements'))", 'cloud details');
  await read("Array.from(document.querySelectorAll('summary')).find(e => e.textContent.includes('Recent model routing measurements')).click()");
  await click('Load measurements'); await until(`${list}?.textContent.includes('cloud-model')`, 'cloud observations');
  await click('Local only');
  await read("Array.from(document.querySelectorAll('summary')).find(e => e.textContent.includes('Recent model routing measurements')).click()");
  await click('Load measurements'); await until(`${list}?.textContent.includes('local-model')`, 'local restored');
  assert.equal(await read(`${list}.textContent.includes('cloud-model')`), false);
  assert.ok(!(await read<string>(`${list}.textContent`)).includes(prompt));
  assert.equal(inferenceRequests, 6, 'reading measurements must not trigger inference');
  console.log(JSON.stringify({ passed: true, browser: browser.browserProduct, productionAssets: true,
    provider: 'controlled-local-http-fixture', localScope: true, cloudConsent: true, scopeReset: true,
    apiContract: true, authenticated: true, noContentOrCredentials: true }));
} finally {
  page?.close(); await browser?.close();
  if (browser) {
    const profile = await realpath(browser.profileDir).catch(() => undefined);
    if (profile) {
      assert.equal(dirname(profile), await realpath(tmpdir())); assert.ok(basename(profile).startsWith('echa-cdp-'));
      await terminateWindowsProfileProcesses(profile, executable);
      for (let attempt = 0; ; attempt++) {
        try { await rm(profile, { recursive: true, force: true, maxRetries: 0 }); break; }
        catch (error) {
          if (attempt >= 60 || !['EBUSY', 'EPERM', 'EACCES', 'ENOTEMPTY'].includes((error as NodeJS.ErrnoException).code ?? '')) throw error;
          await delay(500);
        }
      }
    }
  }
  await app?.dispose(); registry?.dispose();
  if (server) { if ('closeAllConnections' in server) server.closeAllConnections(); const s = server;
    await new Promise<void>((ok, fail) => s.close(error => error ? fail(error) : ok())); }
  if (provider) { provider.closeAllConnections(); const p = provider;
    await new Promise<void>((ok, fail) => p.close(error => error ? fail(error) : ok())); }
  store?.close(); await rm(directory, { recursive: true, force: true, maxRetries: 4, retryDelay: 200 });
}
