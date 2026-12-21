import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { serve } from '@hono/node-server';
import { createApi } from '../src/api.js';
import { createPage, evaluate, launchIsolatedBrowser } from '../src/cdp.js';
import { discoverBrowserExecutable } from '../src/browser-task.js';
import { DurableResearchReports } from '../src/durable-research-reports.js';
import { parseDocument } from '../src/documents.js';
import { ModelRegistry } from '../src/models.js';
import { RemoteResearchStore } from '../src/remote-research-store.js';
import { Store } from '../src/storage.js';

const executable = discoverBrowserExecutable();
assert.ok(executable, 'An installed Chrome or Edge browser is required');
for (const key of Object.keys(process.env)) if (key.toLowerCase() === 'psmodulepath') delete process.env[key];
const directory = await mkdtemp(join(tmpdir(), 'echa-research-pptx-'));
let store: Store | undefined, app: ReturnType<typeof createApi> | undefined, server: ReturnType<typeof serve> | undefined;
let browser: Awaited<ReturnType<typeof launchIsolatedBrowser>> | undefined, page: Awaited<ReturnType<typeof createPage>> | undefined;
let failure: unknown, stage = 'fixture';
try {
  store = new Store(join(directory, 'store.db'));
  const project = store.createProject('Research presentation smoke');
  const policy = store.getProjectPrivacyPolicy(project.id)!;
  const cloud = store.setProjectPrivacyPolicy(project.id, policy.revision, 'cloud-assisted');
  const quote = 'The station opened in 2024.';
  const source = new RemoteResearchStore(store).save(project.id, { url: 'https://example.org/transit', title: 'Transit source', text: quote,
    sha256: createHash('sha256').update(quote).digest('hex'), fetchedAt: new Date().toISOString(), modifiedAt: null, publishedAt: null }, cloud.revision);
  const entries = [{ claim: quote, quote, citation: { sourceId: source.sourceId, sha256: source.sha256, startLine: 1, endLine: 1 } }];
  const reports = new DurableResearchReports(store), draft = await reports.create(project.id, 'Transit report', entries);
  await reports.update(project.id, draft.id, 1, 'Transit report', [{ ...entries[0]!, review: { key: draft.report.entries[0]!.reviewKey, decision: 'accept' } }]);
  const final = await reports.finalize(project.id, draft.id, 2);
  const credential = randomBytes(32).toString('hex');
  app = createApi(store, credential, new ModelRegistry([]), resolve(process.env.ECHA_RESEARCH_WEB_DIR ?? 'web/dist'));
  const api = app;
  server = serve({ hostname: '127.0.0.1', port: 0, fetch: request => api.fetch(request) });
  const local = server;
  if (!local.address()) await new Promise<void>((ok, fail) => { local.once('listening', ok); local.once('error', fail); });
  const address = local.address(); assert.ok(address && typeof address !== 'string');
  const origin = `http://127.0.0.1:${address.port}`;
  browser = await launchIsolatedBrowser(executable);
  page = await createPage(browser.client, origin, undefined, request => {
    if (request.method !== 'DELETE' || request.url !== `${origin}/v1/projects/${project.id}/research/reports/${final.id}` ||
        request.contentType !== 'application/json' || typeof request.postData !== 'string') return false;
    try { return JSON.stringify(JSON.parse(request.postData)) === JSON.stringify({ expectedRevision: final.revision }); }
    catch { return false; }
  });
  const client = browser.client, session = page.sessionId;
  const read = <T>(expression: string) => evaluate<T>(client, session, expression);
  async function until(predicate: () => Promise<boolean> | boolean, label: string) {
    const deadline = Date.now() + 30_000;
    while (Date.now() < deadline) { if (await predicate()) return; await delay(100); }
    throw new Error(`Timed out waiting for ${label}`);
  }
  async function click(selector: string) {
    await until(() => read<boolean>(`Boolean(document.querySelector(${JSON.stringify(selector)}) && !document.querySelector(${JSON.stringify(selector)}).disabled)`), selector);
    await read(`document.querySelector(${JSON.stringify(selector)}).click()`);
  }
  async function button(label: string) {
    const expression = `[...document.querySelectorAll('button')].find(x => x.textContent.trim() === ${JSON.stringify(label)})`;
    await until(() => read<boolean>(`Boolean((${expression}) && !(${expression}).disabled)`), label);
    await read(`(${expression}).click()`);
  }
  await client.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: directory, eventsEnabled: true });
  stage = 'unlock';
  await until(() => read<boolean>("!!document.querySelector('#api-token')"), 'unlock');
  await read("document.querySelector('#api-token').focus()");
  await client.send('Input.insertText', { text: credential }, session);
  await click('.unlock-card button');
  await until(() => read<boolean>("!!document.querySelector('#project-context-select')"), 'project selector');
  await read(`(() => { const x = document.querySelector('#project-context-select'); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(x,${JSON.stringify(project.id)}); x.dispatchEvent(new Event('change',{bubbles:true})); })()`);
  stage = 'open';
  await click('#workspace-projects'); await button('Refresh saved reports'); await button('Open Transit report');
  stage = 'download';
  await button('Download report PPTX');
  const expected = `echa-research-${final.id.slice(0, 8)}-r${final.revision}.pptx`;
  await until(async () => (await readdir(directory)).includes(expected), 'PPTX download');
  const bytes = await readFile(join(directory, expected));
  const parsed = await parseDocument({ name: expected, bytes });
  const text = parsed.chunks.map(chunk => chunk.text).join('\n');
  assert.match(text, /The station opened in 2024/u); assert.match(text, /example\.org\/transit/u);
  assert.match(text, new RegExp(final.receiptSha256!, 'u'));
  stage = 'local-only management';
  const currentPolicy = store.getProjectPrivacyPolicy(project.id)!;
  store.setProjectPrivacyPolicy(project.id, currentPolicy.revision, 'local-only');
  // Reload to refresh the policy query without relying on a stale cache.
  await client.send('Page.reload', {}, session);
  await until(() => read<boolean>("!!document.querySelector('#api-token')"), 'unlock after policy change');
  await read("document.querySelector('#api-token').focus()");
  await client.send('Input.insertText', { text: credential }, session);
  await click('.unlock-card button');
  await until(() => read<boolean>("!!document.querySelector('#workspace-projects')"), 'navigation after policy change');
  await read(`(() => { const x=document.querySelector('#project-context-select'); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(x,${JSON.stringify(project.id)}); x.dispatchEvent(new Event('change',{bubbles:true})); })()`);
  await click('#workspace-projects');
  await button('Refresh saved reports'); await button('Delete Transit report');
  await until(() => read<boolean>("!!document.querySelector('[aria-label=\"Confirm report deletion\"]')"), 'delete confirmation');
  await button('Cancel deletion');
  assert.equal(store.db.prepare('SELECT count(*) AS n FROM research_reports WHERE project_id=? AND id=?').get(project.id, final.id)?.n, 1);
  await button('Delete Transit report'); await button('Confirm report deletion');
  await until(() => read<boolean>("document.body.textContent.includes('Saved report and its receipt deleted.')"), 'local deletion');
  assert.equal(store.db.prepare('SELECT count(*) AS n FROM research_reports WHERE project_id=? AND id=?').get(project.id, final.id)?.n, 0);
  console.log(JSON.stringify({ passed: true, browser: browser.browserProduct, productionAssets: true, realPptx: true, receiptVerified: true, sourcePreserved: true, localOnlyDeletion: true }));
} catch (error) { failure = new Error(`Research PPTX UI smoke failed at ${stage}`, { cause: error }); }
finally {
  const errors: unknown[] = [];
  try { page?.close(); } catch (error) { errors.push(error); }
  try { await browser?.close(); } catch (error) { errors.push(error); }
  try { await app?.dispose(); } catch (error) { errors.push(error); }
  if (server) try { server.closeAllConnections?.(); const local = server; await new Promise<void>((ok, fail) => local.close(error => error ? fail(error) : ok())); } catch (error) { errors.push(error); }
  try { store?.close(); } catch (error) { errors.push(error); }
  try { await rm(directory, { recursive: true, force: true, maxRetries: 4, retryDelay: 200 }); } catch (error) { errors.push(error); }
  if (errors.length) { if (failure) console.warn(`Isolated cleanup reported ${errors.length} error(s).`); else failure = new AggregateError(errors, 'Isolated cleanup failed'); }
}
if (failure) throw failure;
