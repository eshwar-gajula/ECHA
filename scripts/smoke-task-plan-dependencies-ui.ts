import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { serve } from '@hono/node-server';
import { createApi } from '../src/api.js';
import { discoverBrowserExecutable } from '../src/browser-task.js';
import { createPage, evaluate, launchIsolatedBrowser } from '../src/cdp.js';
import { Store } from '../src/storage.js';

// Uses a real production UI, API and SQLite database in an isolated browser profile.
const executable = discoverBrowserExecutable(); assert.ok(executable);
const directory = await mkdtemp(join(tmpdir(), 'echa-plan-dependencies-'));
let store: Store | undefined, app: ReturnType<typeof createApi> | undefined, server: ReturnType<typeof serve> | undefined;
let browser: Awaited<ReturnType<typeof launchIsolatedBrowser>> | undefined, page: Awaited<ReturnType<typeof createPage>> | undefined;
try {
  store = new Store(join(directory, 'state.sqlite'));
  const project = store.createProject('Plan dependencies'), task = store.createTask(project.id, 'Review dependency graph');
  const steps = [
    { id: 'inspect', objective: 'Inspect', acceptance: 'Read source', dependsOn: [] },
    { id: 'build', objective: 'Build', acceptance: 'Build source', dependsOn: ['inspect'] },
    { id: 'test', objective: 'Test', acceptance: 'Verify build', dependsOn: ['build'] }
  ];
  store.saveTaskPlan(project.id, task.id, 0, { steps });
  const token = randomBytes(32).toString('hex');
  app = createApi(store, token, undefined, resolve(process.env.ECHA_SMOKE_WEB_DIR ?? 'web/dist'));
  const api = app; server = serve({ hostname: '127.0.0.1', port: 0, fetch: request => api.fetch(request) });
  if (!server.address()) { const local = server; await new Promise<void>((ok, fail) => { local.once('listening', ok); local.once('error', fail); }); }
  const address = server.address(); assert.ok(address && typeof address !== 'string');
  const base = `http://127.0.0.1:${address.port}`;
  let submitted: string | undefined;
  browser = await launchIsolatedBrowser(executable); page = await createPage(browser.client, base + '/', undefined, request => {
    if (request.method === 'PUT' && new URL(request.url).pathname.endsWith('/plan')) {
      if (typeof request.postData === 'string') submitted = request.postData;
      return true;
    }
    return false;
  });
  const client = browser.client, session = page.sessionId;
  const read = <T>(expression: string) => evaluate<T>(client, session, expression);
  async function until(expression: string, label: string) {
    for (let i = 0; i < 100; i++) { if (await read<boolean>(`Boolean(${expression})`)) return; await delay(100); }
    throw new Error(`Timed out: ${label}`);
  }
  const button = (label: string) => `Array.from(document.querySelectorAll('button')).find(e=>e.textContent.trim()===${JSON.stringify(label)})`;
  await until("document.querySelector('#api-token')", 'unlock');
  await read("document.querySelector('#api-token').focus()"); await client.send('Input.insertText', { text: token }, session);
  await read("document.querySelector('.unlock-card button').click()");
  await until(`Array.from(document.querySelector('#project-context-select')?.options??[]).some(e=>e.value===${JSON.stringify(project.id)})`, 'project');
  await read(`(() => { const e=document.querySelector('#project-context-select'); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(e,${JSON.stringify(project.id)}); e.dispatchEvent(new Event('change',{bubbles:true})); })()`);
  await until("document.querySelector('#workspace-tasks')", 'tasks'); await read("document.querySelector('#workspace-tasks').click()");
  await until(`document.querySelector('[data-task-id="${task.id}"]')`, 'task'); await read(`document.querySelector('[data-task-id="${task.id}"]').click()`);
  await until("document.querySelector('details.task-plan summary')", 'plan'); await read("document.querySelector('details.task-plan summary').click()");
  await until(button('Edit task plan'), 'edit'); await read(`${button('Edit task plan')}.click()`);
  await until("document.querySelector('.task-plan-dependencies input')", 'dependencies');
  const state = await read<{ cycleDisabled: boolean; directDisabled: boolean; checked: boolean; label: string }>(`(() => {
    const steps=[...document.querySelectorAll('.task-plan-step')];
    const option=(i, text)=>[...steps[i].querySelectorAll('.task-plan-dependencies label')].find(e=>e.textContent.includes(text));
    const cycle=option(0,'Test'), direct=option(1,'Inspect');
    return {cycleDisabled:cycle.querySelector('input').disabled,directDisabled:direct.querySelector('input').disabled,
      checked:direct.querySelector('input').checked,label:cycle.textContent};
  })()`);
  assert.equal(state.cycleDisabled, true); assert.equal(state.directDisabled, false); assert.equal(state.checked, true);
  assert.match(state.label, /would create a cycle/u);
  await read(`(() => { const e=[...document.querySelectorAll('.task-plan-step')][1].querySelector('.task-plan-dependencies input'); e.focus(); e.click(); })()`);
  await until(`![...document.querySelectorAll('.task-plan-step')][0].querySelectorAll('.task-plan-dependencies input')[1].disabled`, 'cycle option enabled after removing edge');
  await read(`${button('Save task plan')}.click()`);
  for (let i = 0; i < 100 && store.getTaskPlan(project.id, task.id)?.revision !== 2; i++) await delay(100);
  assert.ok(submitted, 'the UI submitted a plan update');
  const saved = store.getTaskPlan(project.id, task.id); assert.ok(saved); assert.deepEqual(saved.steps.find(step => step.id === 'build')?.dependsOn, []);
  console.log(JSON.stringify({ passed: true, browser: browser.browserProduct, productionAssets: true, cyclePrevention: true, savedDependencyChange: true }));
} finally {
  page?.close(); await browser?.close(); await app?.dispose();
  if (server) { if ('closeAllConnections' in server) server.closeAllConnections(); const local = server; await new Promise<void>((ok, fail) => local.close(error => error ? fail(error) : ok())); }
  store?.close(); await rm(directory, { recursive: true, force: true, maxRetries: 4, retryDelay: 200 });
}
