import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { serve } from '@hono/node-server';
import { createApi } from '../src/api.js';
import { discoverBrowserExecutable } from '../src/browser-task.js';
import { createPage, evaluate, launchIsolatedBrowser, terminateWindowsProfileProcesses } from '../src/cdp.js';
import { Store } from '../src/storage.js';

// Requires a production web build. Uses an isolated database, profile and loopback port.
const executable = discoverBrowserExecutable(); assert.ok(executable);
for (const key of Object.keys(process.env)) if (key.toLowerCase() === 'psmodulepath') delete process.env[key];
const directory = await mkdtemp(join(tmpdir(), 'echa-plan-file-ui-'));
let store: Store | undefined, app: ReturnType<typeof createApi> | undefined, server: ReturnType<typeof serve> | undefined;
let browser: Awaited<ReturnType<typeof launchIsolatedBrowser>> | undefined, page: Awaited<ReturnType<typeof createPage>> | undefined;
try {
  store = new Store(join(directory, 'state.sqlite'));
  const project = store.createProject('Plan editor smoke'), task = store.createTask(project.id, 'Inspect source');
  const token = randomBytes(32).toString('hex'), path = 'src/example.ts';
  const sha256 = createHash('sha256').update('export const example = 1;\n').digest('hex');
  app = createApi(store, token, undefined, resolve('web/dist'));
  const api = app; server = serve({ hostname: '127.0.0.1', port: 0, fetch: request => api.fetch(request) });
  if (!server.address()) await new Promise<void>((ok, fail) => { server!.once('listening', ok); server!.once('error', fail); });
  const address = server.address(); assert.ok(address && typeof address !== 'string');
  const base = `http://127.0.0.1:${address.port}`, planPath = `/v1/projects/${project.id}/tasks/${task.id}/plan`;
  browser = await launchIsolatedBrowser(executable);
  page = await createPage(browser.client, base, undefined, request => {
    const url = new URL(request.url);
    return request.method === 'PUT' && url.origin === base && url.pathname === planPath && !url.search;
  });
  const client = browser.client, session = page.sessionId;
  const read = <T>(expression: string) => evaluate<T>(client, session, expression);
  async function until(expression: string, label: string) {
    for (let i = 0; i < 250; i++) { if (await read<boolean>(`Boolean(${expression})`)) return; await delay(100); }
    throw new Error(`Timed out: ${label}`);
  }
  const button = (label: string) => `Array.from(document.querySelectorAll('button')).find(e => e.textContent.trim() === ${JSON.stringify(label)})`;
  const labelControl = (label: string) => `document.getElementById(Array.from(document.querySelectorAll('label')).find(e => e.textContent.trim() === ${JSON.stringify(label)})?.htmlFor)`;
  async function fill(label: string, value: string) {
    await until(labelControl(label), label); await read(`${labelControl(label)}.focus()`);
    await client.send('Input.insertText', { text: value }, session);
  }
  await until("document.querySelector('#api-token')", 'unlock');
  await read("document.querySelector('#api-token').focus()"); await client.send('Input.insertText', { text: token }, session);
  await read("document.querySelector('.unlock-card button').click()");
  await until(`Array.from(document.querySelector('#project-context-select')?.options ?? []).some(e => e.value === ${JSON.stringify(project.id)})`, 'project');
  await read(`(() => { const e = document.querySelector('#project-context-select'); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(e, ${JSON.stringify(project.id)}); e.dispatchEvent(new Event('change', {bubbles:true})); })()`);
  await until("document.querySelector('#workspace-tasks')", 'tasks navigation'); await read("document.querySelector('#workspace-tasks').click()");
  await until(`document.querySelector('[data-task-id="${task.id}"]')`, 'task');
  await read(`document.querySelector('[data-task-id="${task.id}"]').click()`);
  await until("document.querySelector('details.task-plan summary')", 'plan');
  await read("document.querySelector('details.task-plan summary').click()");
  await until(button('Create task plan'), 'create'); await read(`${button('Create task plan')}.click()`);
  await fill('Objective', 'Inspect example'); await fill('Acceptance criterion', 'Verify the expected file');
  await until(labelControl('Required acceptance evidence'), 'evidence selector');
  await read(`(() => { const e = ${labelControl('Required acceptance evidence')}; Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(e, 'workspace-file-sha256'); e.dispatchEvent(new Event('change', {bubbles:true})); })()`);
  await fill('Workspace file path', path); await fill('Expected SHA-256', sha256);
  await read(`${button('Save task plan')}.click()`);
  await until("document.querySelector('details.task-plan')?.textContent.includes('Task plan saved.')", 'saved plan');
  await until(`document.querySelector('details.task-plan')?.textContent.includes(${JSON.stringify(sha256)})`, 'rendered digest');
  const response = await fetch(base + planPath, { headers: { authorization: `Bearer ${token}` } });
  assert.equal(response.status, 200);
  const body = await response.json() as { plan: { steps: Array<{ acceptanceCheck: unknown }> } };
  assert.deepEqual(body.plan.steps[0]?.acceptanceCheck, { kind: 'workspace-file-sha256', path, sha256 });
  assert.ok((await read<string>("document.querySelector('details.task-plan').textContent")).includes(path));
  console.log(JSON.stringify({ passed: true, browser: browser.browserProduct, productionAssets: true,
    editor: true, saved: true, exactPathAndHashViaAuthenticatedApi: true }));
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
  await app?.dispose();
  if (server) { if ('closeAllConnections' in server) server.closeAllConnections(); const s = server;
    await new Promise<void>((ok, fail) => s.close(error => error ? fail(error) : ok())); }
  store?.close(); await rm(directory, { recursive: true, force: true, maxRetries: 4, retryDelay: 200 });
}
