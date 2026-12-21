import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { serve } from '@hono/node-server';
import { createApi } from '../src/api.js';
import { discoverBrowserExecutable } from '../src/browser-task.js';
import { createPage, evaluate, launchIsolatedBrowser, terminateWindowsProfileProcesses } from '../src/cdp.js';
import { ModelRegistry } from '../src/models.js';
import { Store } from '../src/storage.js';

// Production assets and real project events in an isolated database and browser profile.
const executable = discoverBrowserExecutable(); assert.ok(executable);
for (const key of Object.keys(process.env)) if (key.toLowerCase() === 'psmodulepath') delete process.env[key];
const directory = await mkdtemp(join(tmpdir(), 'echa-activity-categories-'));
let store: Store | undefined, app: ReturnType<typeof createApi> | undefined, server: ReturnType<typeof serve> | undefined;
let browser: Awaited<ReturnType<typeof launchIsolatedBrowser>> | undefined, page: Awaited<ReturnType<typeof createPage>> | undefined;
try {
  store = new Store(join(directory, 'state.sqlite'));
  const project = store.createProject('Activity category smoke'), other = store.createProject('Other project');
  const privateFixtureText = 'PRIVATE FIXTURE CONTENT DO NOT DISPLAY';
  const content = 'Synthetic knowledge content';
  store.syncKnowledgeDocuments(project.id, directory, [{ path: 'notes.txt', content, bytes: Buffer.byteLength(content),
    sha256: createHash('sha256').update(content).digest('hex'), modifiedAt: new Date().toISOString() }], null);
  store.createMemory(project.id, privateFixtureText, 'manual');
  const conversation = store.createConversation(project.id, 'Smoke conversation');
  store.addMessage(project.id, conversation.id, 'user', privateFixtureText);
  store.createConversation(other.id, 'Other project private title');
  const plugin = { id: 'echa.sample.smoke', name: 'Smoke plugin', version: '1.0.0', publisher: 'ECHA',
    description: 'Isolated activity fixture', permissions: ['mcp.read'] as Array<'mcp.read'>, configurationSchema: [],
    mcpTools: ['sample.read'], skills: [], executionMode: 'declarative' as const };
  store.installProjectPlugin(project.id, plugin);
  store.setProjectPluginStatus(project.id, plugin.id, 'enabled', ['mcp.read']);
  store.recordProjectPluginToolEvent(project.id, plugin.id, 'sample.read', 'succeeded');
  store.recordWindowsUiaActionEvent(project.id, 'invoke', 'succeeded');
  // Exercise an invalid historical payload without invoking any desktop action.
  store.db.prepare('INSERT INTO events(id,scope_id,type,payload,created_at) VALUES(?,?,?,?,?)')
    .run(randomUUID(), project.id, 'computer.uia-action', JSON.stringify({ action: privateFixtureText, outcome: privateFixtureText, private: privateFixtureText }), new Date().toISOString());
  const task = store.createTask(project.id, 'Review fixture change');
  store.transitionTask(project.id, task.id, task.revision, 'running');
  store.grantApproval(project.id, task.id, 'workspace.write', new Date(Date.now() + 60_000).toISOString(),
    privateFixtureText, 'a'.repeat(64), 'b'.repeat(64));
  store.revokeApproval(project.id, task.id, 'workspace.write');
  const token = randomBytes(32).toString('hex');
  app = createApi(store, token, new ModelRegistry([]), resolve('web/dist'));
  const api = app;
  server = serve({ hostname: '127.0.0.1', port: 0, fetch: request => api.fetch(request) });
  if (!server.address()) await new Promise<void>((ok, fail) => { server!.once('listening', ok); server!.once('error', fail); });
  const address = server.address(); assert.ok(address && typeof address !== 'string');
  const base = `http://127.0.0.1:${address.port}`;
  const eventUrl = `${base}/v1/projects/${project.id}/events/recent`;
  assert.equal((await fetch(eventUrl)).status, 401);
  const response = await fetch(eventUrl, { headers: { authorization: `Bearer ${token}` } });
  assert.equal(response.status, 200);
  const { events } = await response.json() as { events: Array<{ type: string; payload: unknown }> };
  assert.ok(events.some(event => event.type === 'knowledge.synced'));
  assert.ok(events.some(event => event.type === 'plugin.tool-call'));
  assert.ok(events.some(event => event.type === 'approval.granted'));
  assert.ok(!JSON.stringify(events).includes('Other project private title'));
  assert.ok(!JSON.stringify(events.filter(event => event.type === 'message.created')).includes(privateFixtureText));
  browser = await launchIsolatedBrowser(executable);
  page = await createPage(browser.client, base);
  const client = browser.client, session = page.sessionId;
  const read = <T>(expression: string) => evaluate<T>(client, session, expression);
  async function until(expression: string, label: string) {
    for (let i = 0; i < 250; i++) { if (await read<boolean>(`Boolean(${expression})`)) return; await delay(100); }
    throw new Error(`Timed out: ${label}`);
  }
  await until("document.querySelector('#api-token')", 'unlock');
  await read("document.querySelector('#api-token').focus()");
  await client.send('Input.insertText', { text: token }, session);
  await read("document.querySelector('.unlock-card button').click()");
  await until(`Array.from(document.querySelector('#project-context-select')?.options ?? []).some(e => e.value === ${JSON.stringify(project.id)})`, 'project');
  await read(`(() => { const e = document.querySelector('#project-context-select'); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(e, ${JSON.stringify(project.id)}); e.dispatchEvent(new Event('change', {bubbles:true})); })()`);
  await until("document.querySelector('#workspace-activity')", 'activity navigation');
  await read("document.querySelector('#workspace-activity').click()");
  await until("document.querySelector('.activity-event-list .activity-event') && document.querySelector('.activity-filters select')", 'activity timeline');
  const select = (value: string) => read(`(() => { const e = document.querySelector('.activity-filters select'); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(e, ${JSON.stringify(value)}); e.dispatchEvent(new Event('change', {bubbles:true})); })()`);
  const timeline = "document.querySelector('.activity-event-list').innerText";
  const categories = [
    ['knowledge', ['Project knowledge synchronized', 'Memory saved']],
    ['integrations', ['Plugin installed', 'Plugin tool used']],
    ['conversations', ['Conversation created', 'Message added']],
    ['desktop', ['Desktop action recorded']],
    ['approvals', ['Approval granted', 'Approval revoked']]
  ] as const;
  for (const [category, labels] of categories) {
    await select(category);
    await until(labels.map(label => `${timeline}.includes(${JSON.stringify(label)})`).join(' && '), category);
    const text = await read<string>(timeline);
    assert.ok(!text.includes(privateFixtureText), `${category} must not display raw payload content`);
    assert.ok(!text.includes('Other project private title'), 'project isolation');
  }
  await read("Array.from(document.querySelectorAll('button')).find(e => e.textContent.trim() === 'Clear filters')?.click()");
  await until("document.querySelector('.activity-filters select')?.value === 'all'", 'clear filters');
  console.log(JSON.stringify({ passed: true, browser: browser.browserProduct, productionAssets: true,
    categories: categories.map(([category]) => category), realProjectEvents: true, rawPayloadHidden: true, projectIsolation: true }));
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
