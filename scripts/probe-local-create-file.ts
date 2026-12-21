import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Harness } from '../src/harness.js';
import { ModelRegistry } from '../src/models.js';
import { loadNativeWorkspaceAddon } from '../src/native-workspace.js';
import { Store } from '../src/storage.js';
import { createApi } from '../src/api.js';

const endpoint = process.env.ECHA_PROBE_ENGINEERING_URL, model = process.env.ECHA_PROBE_ENGINEERING_MODEL;
if (!process.argv.includes('--run-local-create-file') || !endpoint || !model ||
    !/^http:\/\/127\.0\.0\.1:[1-9][0-9]{0,4}\/?$/u.test(endpoint) ||
    !/^[A-Za-z0-9][A-Za-z0-9_.:/-]{0,255}$/u.test(model) || /(?:^|[:/-])cloud(?:$|[:/-])/iu.test(model)) {
  throw new Error('EXPLICIT_LOCAL_CREATE_PROBE_CONFIGURATION_REQUIRED');
}
const addon = loadNativeWorkspaceAddon();
if (!addon) throw new Error('NATIVE_WORKSPACE_REQUIRED');
const root = await mkdtemp(join(tmpdir(), 'echa-create-probe-')), previous = process.env.ECHA_WORKSPACE_ROOT;
const store = new Store(':memory:');
let app: ReturnType<typeof createApi> | undefined;
const registry = new ModelRegistry([{ id: 'ollama-custom', kind: 'local', baseUrl: endpoint.replace(/\/$/u, '') + '/v1' }],
  (async (input, init) => {
    const request = new Request(input, init), url = new URL(request.url);
    if (url.origin !== new URL(endpoint).origin || !['/v1/models', '/v1/chat/completions', '/api/show'].includes(url.pathname) ||
        url.search || url.username || url.password) throw new Error('PROBE_NETWORK_DENIED');
    if (url.pathname !== '/v1/models') {
      const body = await request.clone().json() as { model?: string; tools?: Array<{ function?: { name?: string } }> };
      if (body.model !== model) throw new Error('PROBE_MODEL_DENIED');
      if (url.pathname === '/v1/chat/completions') {
        if (!Array.isArray(body.tools)) throw new Error('PROBE_TOOLS_REQUIRED');
        body.tools = body.tools.filter(tool => ['workspace_proposeCreate', 'task_recordCompletion'].includes(tool.function?.name ?? ''));
        return fetch(new Request(request, { body: JSON.stringify(body) }), { redirect: 'error' });
      }
    }
    const response = await fetch(request, { redirect: 'error' });
    if (url.pathname === '/v1/models' && response.ok) {
      const catalog = await response.json() as { data?: Array<{ id?: string }> };
      return Response.json({ data: Array.isArray(catalog.data) ? catalog.data.filter(entry => entry.id === model) : [] });
    }
    return response;
  }) as typeof fetch, { requestTimeoutMs: 90_000, probeTimeoutMs: 5000, maxRoutes: 1 });
try {
  await writeFile(join(root, 'README.md'), 'An authored test workspace.\n', { flag: 'wx' });
  if (process.argv.includes('--verify-isolated')) {
    await writeFile(join(root, 'greeting.test.mjs'), 'import test from "node:test"; import assert from "node:assert/strict"; import { greeting } from "./greeting.ts"; test("greeting", () => assert.equal(greeting, "hello"));\n', { flag: 'wx' });
  }
  process.env.ECHA_WORKSPACE_ROOT = root;
  const project = store.createProject('Synthetic creation probe');
  const task = store.createTask(project.id, 'Use workspace_proposeCreate to propose a new file named greeting.ts with content exactly: export const greeting = "hello"; followed by a newline. Do not apply the file. Then call task_recordCompletion to report the proposal for review.');
  const harness = new Harness(store, registry, root, undefined, undefined, addon);
  const result = await harness.runNext(project.id, {
    privacy: 'local-only', model, providerId: 'ollama-custom', workspaceRoot: root, taskId: task.id,
    maxSteps: 8, signal: AbortSignal.timeout(180_000)
  }, () => {});
  const proposals = store.db.prepare('SELECT id FROM patch_proposals WHERE project_id=? AND task_id=?').all(project.id, task.id) as Array<{ id: string }>;
  const proposal = proposals.length === 1 ? store.getPatchProposal(project.id, proposals[0]!.id) : undefined;
  const unchanged = await stat(join(root, 'greeting.ts')).then(() => false, () => true);
  console.log(JSON.stringify({ evidence: 'live-local-model', state: result?.state, proposals: proposals.length,
    exact: proposal?.operation === 'create' && proposal.path === 'greeting.ts' && proposal.newContent === 'export const greeting = "hello";\n', unchanged }));
  assert.equal(result?.state, 'verifying');
  assert.equal(proposal?.operation, 'create'); assert.equal(proposal?.path, 'greeting.ts');
  assert.equal(proposal?.newContent, 'export const greeting = "hello";\n'); assert.equal(unchanged, true);
  assert.equal(await readFile(join(root, 'README.md'), 'utf8'), 'An authored test workspace.\n');
  if (process.argv.includes('--verify-isolated')) {
    const token = randomBytes(32).toString('hex');
    app = createApi(store, token, registry, undefined, harness);
    const post = (path: string, body?: unknown) => app!.request(`/v1/projects/${project.id}${path}`, {
      method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) })
    });
    assert.equal((await post(`/patch-proposals/${proposal!.id}/apply`)).status, 409);
    assert.equal((await post(`/patch-proposals/${proposal!.id}/approve`)).status, 201);
    assert.equal((await post(`/patch-proposals/${proposal!.id}/apply`)).status, 200);
    assert.equal(await readFile(join(root, 'greeting.ts'), 'utf8'), 'export const greeting = "hello";\n');
    for (const kind of ['build', 'lint', 'test']) {
      const response = await post(`/tasks/${task.id}/workspace/${kind}`);
      assert.equal(response.status, 200, `${kind} must complete on the configured local runtime.`);
    }
    const receipts = store.workspaceEvidence(project.id, task.id);
    const ids = ['build', 'test', 'lint'].map(kind => {
      const entry = receipts.find(receipt => receipt.kind === kind && receipt.success && receipt.complete);
      assert.ok(entry, `A complete ${kind} receipt is required.`);
      return entry.id;
    });
    const verification = await post(`/tasks/${task.id}/verify`, {
      evidence: 'Reviewed the authored module and verified its behavior with the local isolated test suite.',
      claims: store.getTaskWorkspaceCompletionClaims(project.id, task.id), workspaceEvidenceIds: ids
    });
    assert.equal(verification.status, 200);
    const final = await verification.json() as { state: string };
    assert.equal(final.state, 'completed');
    console.log(JSON.stringify({ evidence: 'live-local-model', approved: true, build: true, lint: true, isolatedTests: true, state: final.state }));
  }
} finally {
  if (previous === undefined) delete process.env.ECHA_WORKSPACE_ROOT; else process.env.ECHA_WORKSPACE_ROOT = previous;
  app?.dispose(); registry.dispose(); store.close(); await rm(root, { recursive: true, force: true, maxRetries: 4, retryDelay: 200 });
}
