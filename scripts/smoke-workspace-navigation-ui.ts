import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { serve } from '@hono/node-server';
import { createApi } from '../src/api.js';
import { createPage, evaluate, launchIsolatedBrowser } from '../src/cdp.js';
import { discoverBrowserExecutable } from '../src/browser-task.js';
import { ModelRegistry } from '../src/models.js';
import { Store } from '../src/storage.js';

const executable = discoverBrowserExecutable();
assert.ok(executable, 'An installed Chrome or Edge browser is required');
for (const key of Object.keys(process.env)) if (key.toLowerCase() === 'psmodulepath') delete process.env[key];
const directory = await mkdtemp(join(tmpdir(), 'echa-navigation-ui-'));
let store: Store | undefined, app: ReturnType<typeof createApi> | undefined, server: ReturnType<typeof serve> | undefined;
let browser: Awaited<ReturnType<typeof launchIsolatedBrowser>> | undefined, page: Awaited<ReturnType<typeof createPage>> | undefined;
let failure: unknown;
try {
  store = new Store(join(directory, 'store.db'));
  const first = store.createProject('Navigation first'), second = store.createProject('Navigation second');
  const task = store.createTask(first.id, 'Navigation decision fixture');
  const claim = store.claimTaskRunLease(first.id, task.id); assert.ok(claim);
  store.createTaskQuestion(first.id, task.id, claim.task.revision, 'Which option should be used?', claim.leaseId);
  const token = randomBytes(32).toString('hex');
  app = createApi(store, token, new ModelRegistry([]), resolve('web/dist'));
  server = serve({ hostname: '127.0.0.1', port: 0, fetch: app.fetch });
  const local = server;
  if (!local.address()) await new Promise<void>((ok, fail) => { local.once('listening', ok); local.once('error', fail); });
  const address = local.address(); assert.ok(address && typeof address !== 'string');
  browser = await launchIsolatedBrowser(executable);
  page = await createPage(browser.client, 'http://127.0.0.1:' + address.port + '/');
  const client = browser.client, session = page.sessionId;
  const read = <T>(expression: string) => evaluate<T>(client, session, expression);
  async function accessible(selector: string) {
    const document = await client.send('DOM.getDocument', {}, session);
    const element = await client.send('DOM.querySelector', { nodeId: (document.root as { nodeId: number }).nodeId, selector }, session);
    assert.ok(element.nodeId);
    const tree = await client.send('Accessibility.getPartialAXTree', { nodeId: element.nodeId, fetchRelatives: false }, session);
    const nodes = tree.nodes as Array<{ name?: { value?: string }; description?: { value?: string }; role?: { value?: string } }>;
    assert.ok(nodes[0]);
    return nodes[0];
  }
  async function until(expression: string, label: string) {
    for (let i = 0; i < 300; i++) { if (await read<boolean>('Boolean(' + expression + ')')) return; await delay(100); }
    throw new Error('Timed out waiting for ' + label);
  }
  async function click(selector: string) {
    assert.equal(await read<boolean>('(() => {const e=document.querySelector(' + JSON.stringify(selector) + ');if(!e || e.disabled)return false;e.focus();e.click();return true;})()'), true);
  }
  async function project(id: string) {
    await until('Array.from(document.querySelector("#project-context-select")?.options ?? []).some(o=>o.value === ' + JSON.stringify(id) + ')', 'project options');
    await read('(() => {const e=document.querySelector("#project-context-select");Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,"value").set.call(e,' + JSON.stringify(id) + ');e.dispatchEvent(new Event("change",{bubbles:true}));})()');
    await until('document.querySelector("#project-context-select")?.value === ' + JSON.stringify(id), 'project selection');
  }
  async function metrics(width: number, height: number, mobile: boolean) {
    await client.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile }, session);
  }
  await metrics(1440, 900, false);
  await until('document.querySelector("#api-token")', 'unlock');
  await read('document.querySelector("#api-token").focus()'); await client.send('Input.insertText', { text: token }, session);
  await click('.unlock-card button');
  await until('document.querySelector("#workspace-home") && document.querySelector("#home-title")', 'home');
  const ids = ['home', 'activity', 'tasks', 'projects', 'memory', 'apps', 'inbox', 'agents', 'chat', 'developer', 'artifacts', 'settings'];
  assert.deepEqual(await read<string[]>('[...document.querySelectorAll(".primary-navigation button")].map(e=>e.id.replace("workspace-",""))'), ids);
  await project(first.id);
  await until('document.querySelector("#workspace-inbox small")?.getAttribute("aria-label") === "1 item needs attention"', 'scoped attention badge');
  await until('document.querySelector("#workspace-inbox")?.getAttribute("aria-label") === "Inbox, 1 item needs attention"', 'inbox accessible name');
  const inboxAX = await accessible('#workspace-inbox');
  assert.equal(inboxAX.role?.value, 'button');
  assert.equal(inboxAX.name?.value, 'Inbox, 1 item needs attention');
  const agentAX = await accessible('#workspace-agents');
  assert.equal(agentAX.name?.value, 'ECHA Agent');
  assert.ok(agentAX.description?.value);
  const agentDescription = await read<string | null>('document.getElementById(document.querySelector("#workspace-agents").getAttribute("aria-describedby"))?.textContent ?? null');
  assert.ok(agentDescription);
  assert.equal(await read('document.querySelector("#workspace-agents").getAttribute("aria-label")'), 'ECHA Agent');
  await until('document.querySelector(".home-review-count")?.textContent === "1"', 'home attention count');
  await click('#workspace-inbox');
  await until('document.querySelector(".inbox-filter-options button")', 'inbox filters');
  const filters = '.inbox-filter-options button';
  async function filter(index: number) {
    assert.equal(await read<boolean>('(() => {const b=document.querySelectorAll(' + JSON.stringify(filters) + ')[' + index + '];if(!b)return false;b.focus();b.click();return true;})()'), true);
    await until('document.querySelectorAll(' + JSON.stringify(filters) + ')[' + index + ']?.getAttribute("aria-pressed") === "true"', 'filter selection');
  }
  async function counts() {
    return read<string[]>('[...document.querySelectorAll(' + JSON.stringify(filters) + ')].map(b=>b.querySelector("span").textContent)');
  }
  await until('document.querySelectorAll(".inbox-filter-options button span")[1]?.textContent === "1"', 'inbox counts');
  assert.deepEqual(await counts(), ['1', '1', '0', '0']);
  await filter(1);
  await until('document.querySelector(".activity-inbox-list")?.textContent.includes("Which option should be used?")', 'attention question');
  await read('document.querySelector(".inbox-filters input").focus()');
  await client.send('Input.insertText', { text: 'unmatched search' }, session);
  await until('document.querySelectorAll(".inbox-filter-options button span")[0]?.textContent === "0"', 'search counts');
  assert.deepEqual(await counts(), ['0', '0', '0', '0']);
  await click('.inbox-filters .activity-secondary-button');
  await until('document.querySelectorAll(".inbox-filter-options button span")[0]?.textContent === "1"', 'cleared counts');
  await click('#workspace-home');
  await until('document.querySelector("#home-title")', 'home after inbox');
  assert.equal(await read('document.querySelector("#workspace-home").getAttribute("aria-current")'), 'page');
  for (const id of ids.slice(1)) {
    await click('#workspace-' + id);
    await until('document.querySelector("#workspace-' + id + '")?.getAttribute("aria-current") === "page"', id + ' active');
    assert.equal(await read('document.querySelectorAll(".primary-navigation [aria-current=page]").length'), 1);
  }
  await click('#workspace-home');
  await until('document.querySelector("#home-title")', 'return home');
  await project(second.id);
  await until('!document.querySelector("#workspace-inbox small") && document.querySelector(".home-review-count")?.textContent === "0"', 'scope isolation');
  await metrics(390, 844, true);
  await until('getComputedStyle(document.querySelector(".mobile-nav")).display === "grid"', 'mobile navigation');
  assert.deepEqual(await read<string[]>('[...document.querySelectorAll(".mobile-nav button")].map(e=>e.textContent)'), ['More', 'Chat', 'Activity', 'Home', 'Developer']);
  async function mobileButton(label: string) {
    assert.equal(await read<boolean>('(() => {const b=[...document.querySelectorAll(".mobile-nav button")].find(e=>e.textContent===' + JSON.stringify(label) + ');if(!b || b.disabled)return false;b.click();return true;})()'), true);
  }
  await mobileButton('More');
  await until('getComputedStyle(document.querySelector(".sidebar")).display !== "none"', 'mobile workspace menu');
  await click('#workspace-inbox');
  await until('document.querySelector(".inbox-filter-options") && getComputedStyle(document.querySelector(".inbox-filter-options")).display === "grid"', 'mobile inbox filters');
  await filter(1);
  assert.deepEqual(await read<number[]>('[...document.querySelectorAll(".inbox-filter-options button")].map(b=>Math.round(b.getBoundingClientRect().height))'), [44, 44, 44, 44]);
  await mobileButton('More');
  await click('#workspace-memory');
  await until('document.querySelector("#workspace-memory")?.getAttribute("aria-current") === "page" && getComputedStyle(document.querySelector(".main-panel")).display !== "none"', 'mobile memory');
  await mobileButton('Activity');
  await until('document.querySelector("#workspace-activity")?.getAttribute("aria-current") === "page"', 'mobile activity');
  await mobileButton('Home');
  await until('document.querySelector("#home-title") && document.querySelector("#workspace-home")?.getAttribute("aria-current") === "page"', 'mobile home');
  console.log(JSON.stringify({ passed: true, browser: browser.browserProduct, productionAssets: true, workspaceAndToolLinks: ids.length,
    currentPage: true, scopedAttention: true, homeAttention: true, mobileNavigation: true, inboxQuickFilters: true, searchCounts: true,
    accessibilityTreeNames: true }));
} catch (error) { failure = error; }
finally {
  const errors: unknown[] = [];
  try { page?.close(); } catch (error) { errors.push(error); }
  try { await browser?.close(); } catch (error) { errors.push(error); }
  try { app?.dispose(); } catch (error) { errors.push(error); }
  if (server) try {
    if ('closeAllConnections' in server) server.closeAllConnections();
    const local = server; await new Promise<void>((ok, fail) => local.close(error => error ? fail(error) : ok()));
  } catch (error) { errors.push(error); }
  try { store?.close(); } catch (error) { errors.push(error); }
  try { await rm(directory, { recursive: true, force: true, maxRetries: 4, retryDelay: 200 }); } catch (error) { errors.push(error); }
  if (errors.length && !failure) failure = new AggregateError(errors, 'Isolated cleanup failed');
}
if (failure) throw failure;
