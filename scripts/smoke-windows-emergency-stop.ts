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
import { WindowsUiaService, type WindowsUiaTransport } from '../src/windows-uia.js';

// Production UI with a controlled transport. No native desktop actions or screenshots occur.
const executable = discoverBrowserExecutable();
assert.ok(executable, 'An installed Chrome or Edge browser is required');
for (const key of Object.keys(process.env)) if (key.toLowerCase() === 'psmodulepath') delete process.env[key];
const directory = await mkdtemp(join(tmpdir(), 'echa-uia-stop-ui-'));
const store = new Store(join(directory, 'echa.db'));
const project = store.createProject('Emergency stop smoke');
const other = store.createProject('Other project');
const signals: AbortSignal[] = [];
const wait = (signal?: AbortSignal): Promise<never> => {
  assert.ok(signal); signals.push(signal);
  return new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(new Error('stopped')), { once: true }));
};
const transport: WindowsUiaTransport = {
  enumerate: async () => ({ windows: [{ identity: { hwnd: '321', process_id: 987, creation_time: '123456789', session_id: 1 },
    process_name: 'fixture.exe', title: 'Controlled fixture', foreground: true }], truncated: false }),
  inspect: async () => ({ nodes: [], visited: 0, truncated: false }),
  act: async (_target, _action, signal) => wait(signal), capture: async (_target, signal) => wait(signal)
};
const service = new WindowsUiaService(transport, 'win32', Date.now, event => store.recordWindowsUiaActionEvent(event.projectId, event.action, event.outcome));
const target = (await service.listWindows(project.id)).windows[0]!;
const otherTarget = (await service.listWindows(other.id)).windows[0]!;
const action = { kind: 'invoke' as const, controlType: 50000 as const, automationId: 'test', expectedName: 'Test',
  expectedBounds: { left: 0, top: 0, right: 20, bottom: 20 } };
const active = service.approveAction(project.id, target.id, action);
const actionResult = service.executeAction(project.id, active.approvalId).then(() => 'unexpected', error => String(error.code));
const pending = service.approveCapture(project.id, target.id);
const unrelated = service.approveCapture(other.id, otherTarget.id);
const token = randomBytes(32).toString('hex');
const app = createApi(store, token, new ModelRegistry([]), resolve('web/dist'), undefined, undefined, service);
const server = serve({ hostname: '127.0.0.1', port: 0, fetch: request => app.fetch(request) });
let browser: Awaited<ReturnType<typeof launchIsolatedBrowser>> | undefined;
let page: Awaited<ReturnType<typeof createPage>> | undefined;
let failure: unknown;
try {
  if (!server.address()) await new Promise<void>((ok, fail) => { server.once('listening', ok); server.once('error', fail); });
  const address = server.address(); assert.ok(address && typeof address !== 'string');
  browser = await launchIsolatedBrowser(executable);
  const origin = `http://127.0.0.1:${address.port}`;
  const stopPath = `/v1/projects/${project.id}/computer/windows/emergency-stop`;
  page = await createPage(browser.client, `${origin}/`, undefined, request => request.method === 'POST' && request.url === origin + stopPath);
  const client = browser.client, session = page.sessionId;
  await client.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false }, session);
  const read = <T>(expression: string) => evaluate<T>(client, session, expression);
  async function until(expression: string, label: string) {
    for (let i = 0; i < 200; i++) { if (await read<boolean>(expression)) return; await delay(100); }
    throw new Error(`Timed out waiting for ${label}`);
  }
  await until("!!document.querySelector('#api-token')", 'unlock');
  await read("document.querySelector('#api-token').focus()");
  await client.send('Input.insertText', { text: token }, session);
  await read("document.querySelector('.unlock-card button').click()");
  await until("!!document.querySelector('#workspace-settings')", 'settings navigation');
  await until("!!document.querySelector('#project-context-select')", 'project selector');
  await read(`(() => { const select = document.querySelector('#project-context-select');
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(select, ${JSON.stringify(project.id)});
    select.dispatchEvent(new Event('change', { bubbles: true })); })()`);
  await until(`document.querySelector('#project-context-select')?.value === ${JSON.stringify(project.id)}`, 'selected fixture project');
  await read("document.querySelector('#workspace-settings').click()");
  await until("!!document.querySelector('.windows-uia-panel button.danger')", 'emergency stop control');
  await read(`([...document.querySelectorAll('.windows-uia-panel button')].find(b => b.textContent.includes('Emergency stop'))).click()`);
  await until("document.querySelector('.windows-uia-panel [role=status]')?.textContent.includes('may have reached')", 'uncertain action warning');
  assert.equal(signals.length, 1); assert.equal(signals[0]?.aborted, true);
  assert.equal(await actionResult, 'WINDOWS_UIA_ACTION_OUTCOME_UNKNOWN');
  await assert.rejects(service.executeCapture(project.id, pending.approvalId));
  assert.equal(service.revokeCapture(other.id, unrelated.approvalId), true);
  assert.throws(() => service.approveAction(project.id, target.id, action));
  console.log(JSON.stringify({ passed: true, browser: browser.browserProduct, productionAssets: true,
    controlledTransport: true, nativeDesktopActions: false, scopedCancellation: true, revokedGrants: true, uncertainActionWarning: true }));
} catch (error) { failure = error; }
finally {
  const errors: unknown[] = [];
  try { page?.close(); } catch (error) { errors.push(error); }
  try { await browser?.close(); } catch (error) { errors.push(error); }
  service.dispose(); app.dispose();
  if ('closeAllConnections' in server) server.closeAllConnections();
  try { await new Promise<void>((ok, fail) => server.close(error => error ? fail(error) : ok())); } catch (error) { errors.push(error); }
  store.close();
  try { await rm(directory, { recursive: true, force: true, maxRetries: 4, retryDelay: 200 }); } catch (error) { errors.push(error); }
  if (errors.length && !failure) failure = new AggregateError(errors, 'Isolated smoke cleanup failed');
}
if (failure) throw failure;
