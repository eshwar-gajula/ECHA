import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { serve } from '@hono/node-server';
import { createApi } from '../src/api.js';
import { discoverBrowserExecutable } from '../src/browser-task.js';
import { createPage, evaluate, launchIsolatedBrowser, terminateWindowsProfileProcesses } from '../src/cdp.js';
import { Store } from '../src/storage.js';

// Requires a production web build. All records, credentials, and browser state are isolated.
const executable = discoverBrowserExecutable();
assert.ok(executable);
for (const key of Object.keys(process.env)) if (key.toLowerCase() === 'psmodulepath') delete process.env[key];
const directory = await mkdtemp(join(tmpdir(), 'echa-activity-artifact-ui-'));
let store: Store | undefined, app: ReturnType<typeof createApi> | undefined, server: ReturnType<typeof serve> | undefined;
let browser: Awaited<ReturnType<typeof launchIsolatedBrowser>> | undefined, page: Awaited<ReturnType<typeof createPage>> | undefined;
try {
  store = new Store(join(directory, 'state.sqlite'));
  const project = store.createProject('Artifact navigation smoke');
  const otherProject = store.createProject('Other project');
  const conversation = store.createConversation(project.id, 'Report');
  const message = store.addMessage(project.id, conversation.id, 'assistant', '# Project report\n\nVerified artifact content.');
  const artifact = store.createProjectArtifactFromMessage(project.id, conversation.id, message.id, 'smoke-artifact')?.artifact;
  assert.ok(artifact);
  const token = randomBytes(32).toString('hex');
  app = createApi(store, token, undefined, resolve('web/dist'));
  const api = app;
  server = serve({ hostname: '127.0.0.1', port: 0, fetch: request => api.fetch(request) });
  if (!server.address()) await new Promise<void>((ok, fail) => { server!.once('listening', ok); server!.once('error', fail); });
  const address = server.address(); assert.ok(address && typeof address !== 'string');
  browser = await launchIsolatedBrowser(executable);
  page = await createPage(browser.client, `http://127.0.0.1:${address.port}`);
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
  const link = `Array.from(document.querySelectorAll('button')).find(e => e.getAttribute('aria-label') === ${JSON.stringify(`Open artifact: ${artifact.name}`)})`;
  await until(link, 'artifact event link');
  await read(`${link}.click()`);
  await until(`document.querySelector('#artifact-select-${artifact.id}[aria-current="page"]')`, 'selected artifact');
  await until("document.querySelector('.artifacts-editor-panel')?.textContent.includes('Project report') || document.querySelector('.artifacts-editor-panel textarea')?.value.includes('Project report')", 'artifact content');
  assert.equal(store.listProjectArtifacts(otherProject.id)?.artifacts.length, 0);
  console.log(JSON.stringify({ passed: true, browser: browser.browserProduct, productionAssets: true,
    persistedArtifactEvent: true, exactArtifactSelected: true, contentLoaded: true, isolatedProject: true }));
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
