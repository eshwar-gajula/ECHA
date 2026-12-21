import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { serve } from '@hono/node-server';
import { strFromU8, unzipSync } from 'fflate';
import { createApi } from '../src/api.js';
import { createPage, evaluate, launchIsolatedBrowser } from '../src/cdp.js';
import { discoverBrowserExecutable } from '../src/browser-task.js';
import { ModelRegistry } from '../src/models.js';
import { Store } from '../src/storage.js';
import { parseDocument } from '../src/documents.js';

const executable = discoverBrowserExecutable();
assert.ok(executable, 'A supported local browser is required.');
for (const key of Object.keys(process.env)) if (key.toLowerCase() === 'psmodulepath') delete process.env[key];
const directory = await mkdtemp(join(tmpdir(), 'echa-formula-ui-'));
let store: Store | undefined, app: ReturnType<typeof createApi> | undefined, server: ReturnType<typeof serve> | undefined;
let browser: Awaited<ReturnType<typeof launchIsolatedBrowser>> | undefined, page: Awaited<ReturnType<typeof createPage>> | undefined;
let failure: unknown;
try {
  store = new Store(join(directory, 'store.db'));
  const project = store.createProject('Formula smoke'), other = store.createProject('Other smoke');
  const conversation = store.createConversation(project.id, 'Formula fixture');
  const message = store.addMessage(project.id, conversation.id, 'assistant', '# Sales\n', 'formula-fixture-message');
  const { id } = store.createProjectArtifactFromMessage(project.id, conversation.id, message.id, 'formula-fixture-artifact')!.artifact;
  const content = '| Item | Amount |\n| --- | --- |\n| First | `12` |\n| Second | `8` |\n| Total | `=SUM(B2:B3)` |\n| Literal | =SUM(B2:B3) |\n';
  const token = randomBytes(32).toString('hex'), headers = { authorization: `Bearer ${token}` };
  app = createApi(store, token, new ModelRegistry([]), resolve(process.env.ECHA_SMOKE_WEB_DIR ?? 'web/dist'));
  const api = app, statuses: number[] = [];
  const base = `/v1/projects/${project.id}/artifacts/${id}`;
  server = serve({ hostname: '127.0.0.1', port: 0, fetch: async request => {
    const response = await api.fetch(request);
    if (new URL(request.url).pathname === base + '/versions/2/export.xlsx') statuses.push(response.status);
    return response;
  } });
  const local = server;
  if (!local.address()) await new Promise<void>((ok, fail) => { local.once('listening', ok); local.once('error', fail); });
  const address = local.address(); assert.ok(address && typeof address !== 'string');
  browser = await launchIsolatedBrowser(executable);
  const origin = `http://127.0.0.1:${address.port}`;
  let saveApproved = false, saveDiagnostic = 'no request';
  page = await createPage(browser.client, origin + '/', undefined, request => {
    if (request.method === 'PUT') saveDiagnostic = `PUT content-type=${String(request.contentType)} body=${typeof request.postData}`;
    if (saveApproved || request.method !== 'PUT' || typeof request.contentType !== 'string' ||
        request.contentType.split(';', 1)[0]?.trim().toLowerCase() !== 'application/json' ||
        typeof request.url !== 'string' || typeof request.postData !== 'string') return false;
    const url = new URL(request.url);
    if (url.origin !== origin || url.pathname !== base || url.search) return false;
    try {
      const body = JSON.parse(request.postData) as { content?: string; expectedVersion?: number };
      saveDiagnostic = `contentMatches=${body.content === content} expectedVersion=${body.expectedVersion} length=${body.content?.length}/${content.length}`;
      if (body.content !== content || body.expectedVersion !== 1) return false;
    } catch { return false; }
    saveApproved = true; return true;
  });
  const client = browser.client, session = page.sessionId;
  await client.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: directory, eventsEnabled: true });
  let filename = '', completed = false;
  const unsubscribe = client.onEvent(event => {
    if (event.method === 'Browser.downloadWillBegin') filename = String(event.params?.suggestedFilename ?? '');
    if (event.method === 'Browser.downloadProgress' && event.params?.state === 'completed') completed = true;
  });
  const read = <T>(expression: string) => evaluate<T>(client, session, expression);
  async function until(expression: string, label: string) {
    const deadline = Date.now() + 30_000;
    while (Date.now() < deadline) { if (await read<boolean>(`Boolean(${expression})`)) return; await delay(100); }
    const detail = await read<string>(`Array.from(document.querySelectorAll('[role=alert], [role=status], .artifacts-editor-footer')).map(e=>e.textContent).join(' | ').slice(0,800)`);
    throw new Error(`Timed out waiting for ${label}: ${detail}; saveApproved=${saveApproved}; ${saveDiagnostic}`);
  }
  async function click(selector: string) {
    await until(`document.querySelector(${JSON.stringify(selector)}) && !document.querySelector(${JSON.stringify(selector)}).disabled`, selector);
    await read(`document.querySelector(${JSON.stringify(selector)}).click()`);
  }
  await until("document.querySelector('#api-token')", 'unlock');
  await read("document.querySelector('#api-token').focus()"); await client.send('Input.insertText', { text: token }, session);
  await click('.unlock-card button');
  await until(`Array.from(document.querySelector('#project-context-select')?.options??[]).some(o=>o.value===${JSON.stringify(project.id)})`, 'project');
  await read(`(() => {const e=document.querySelector('#project-context-select');Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(e,${JSON.stringify(project.id)});e.dispatchEvent(new Event('change',{bubbles:true}));})()`);
  await click('#workspace-artifacts'); await click(`#artifact-select-${id}`);
  await until("document.querySelector('#artifact-document-content')", 'artifact editor');
  await read("document.querySelector('.artifacts-spreadsheet-help').open=true");
  assert.equal(await read("document.querySelector('.artifacts-spreadsheet-help').textContent.includes('SUM')"), true);
  await read(`(() => {const el=document.querySelector('#artifact-document-content');
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(el,${JSON.stringify(content)});
    el.dispatchEvent(new Event('input',{bubbles:true}));el.dispatchEvent(new Event('change',{bubbles:true}));})()`);
  await until("document.querySelector('[data-artifact-action=save-revision]') && !document.querySelector('[data-artifact-action=save-revision]').disabled", 'dirty draft');
  await click('[data-artifact-action="save-revision"]');
  await until("document.querySelector('[data-artifact-action=export-xlsx]')?.getAttribute('data-artifact-version') === '2'", 'saved revision');
  await click('[data-artifact-action="export-xlsx"]');
  const deadline = Date.now() + 45_000;
  while (Date.now() < deadline && !completed) await delay(100);
  unsubscribe();
  assert.ok(completed, 'Browser must complete the download.');
  assert.equal(filename, `echa-response-${id.slice(0, 8)}-v2.xlsx`);
  assert.deepEqual(statuses, [200]); assert.ok(saveApproved);
  const bytes = await readFile(join(directory, filename)), files = unzipSync(bytes);
  const sheet = strFromU8(files['xl/worksheets/sheet2.xml']!);
  assert.match(sheet, /<c r="B2"><v>12<\/v><\/c>/u);
  assert.match(sheet, /<c r="B3"><v>8<\/v><\/c>/u);
  assert.match(sheet, /<c r="B4"><f>SUM\(B2:B3\)<\/f><\/c>/u);
  assert.match(sheet, /<c r="B5" t="inlineStr"><is><t xml:space="preserve">=SUM\(B2:B3\)/u);
  for (const [name, data] of Object.entries(files)) if (name.endsWith('.rels')) assert.doesNotMatch(strFromU8(data), /TargetMode="External"/u);
  const extracted = (await parseDocument({ name: 'download.xlsx', bytes })).chunks.map(chunk => chunk.text).join('\n');
  assert.match(extracted, /Amount: =SUM\(B2:B3\)/u);
  assert.equal((await api.request(`/v1/projects/${other.id}/artifacts/${id}/versions/2/export.xlsx`, { headers })).status, 404);
  console.log(JSON.stringify({ passed: true, browser: browser.browserProduct, productionAssets: true, revision: 2,
    browserDownload: true, numericCells: true, formulaCell: true, literalText: true, importRoundTrip: true, foreignProjectDenied: true }));
} catch (error) { failure = error; }
finally {
  const errors: unknown[] = [];
  try { page?.close(); } catch (error) { errors.push(error); }
  try { await browser?.close(); } catch (error) { errors.push(error); }
  try { await app?.dispose(); } catch (error) { errors.push(error); }
  if (server) try { if ('closeAllConnections' in server) server.closeAllConnections(); const local = server; await new Promise<void>((ok, fail) => local.close(error => error ? fail(error) : ok())); } catch (error) { errors.push(error); }
  try { store?.close(); } catch (error) { errors.push(error); }
  try { await rm(directory, { recursive: true, force: true, maxRetries: 4, retryDelay: 200 }); } catch (error) { errors.push(error); }
  if (errors.length && !failure) failure = new AggregateError(errors, 'Isolated cleanup failed');
}
if (failure) throw failure;
