import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Harness } from '../src/harness.js';
import { ModelRegistry } from '../src/models.js';
import { loadNativeWorkspaceAddon } from '../src/native-workspace.js';
import { Store } from '../src/storage.js';

// Explicit opt-in. Only the authored fixture may reach the literal loopback model.
const endpoint = process.env.ECHA_PROBE_ENGINEERING_URL, model = process.env.ECHA_PROBE_ENGINEERING_MODEL;
if (!process.argv.includes('--run-local-isolated-agent') || !endpoint || !model ||
    !/^http:\/\/127\.0\.0\.1:[1-9][0-9]{0,4}\/?$/u.test(endpoint) ||
    !/^[A-Za-z0-9][A-Za-z0-9_.:/-]{0,255}$/u.test(model) || /(?:^|[:/-])cloud(?:$|[:/-])/iu.test(model)) {
  throw new Error('EXPLICIT_LOCAL_ISOLATED_AGENT_CONFIGURATION_REQUIRED');
}
const addon = loadNativeWorkspaceAddon();
if (!addon) throw new Error('NATIVE_WORKSPACE_REQUIRED');
const root = await mkdtemp(join(tmpdir(), 'echa-isolated-agent-probe-')), previous = process.env.ECHA_WORKSPACE_ROOT;
const store = new Store(':memory:');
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
        body.tools = body.tools.filter(tool => ['workspace_testSources', 'task_recordCompletion'].includes(tool.function?.name ?? ''));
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
  await writeFile(join(root, 'math.js'), 'export const add = (a, b) => a + b;\n', { flag: 'wx' });
  await writeFile(join(root, 'math.test.js'), 'import test from "node:test"; import assert from "node:assert/strict"; import { add } from "./math.js"; test("addition", () => assert.equal(add(2, 3), 5));\n', { flag: 'wx' });
  await writeFile(join(root, 'package.json'), '{"type":"module"}', { flag: 'wx' });
  process.env.ECHA_WORKSPACE_ROOT = root;
  const project = store.createProject('Synthetic isolated agent probe');
  const task = store.createTask(project.id, 'Run workspace_testSources with no arguments. Inspect the complete passing test result. Then use task_recordCompletion with concise evidence that the tests passed. Do not modify files.');
  const result = await new Harness(store, registry, root, undefined, undefined, addon).runNext(project.id, {
    privacy: 'local-only', model, providerId: 'ollama-custom', workspaceRoot: root, taskId: task.id,
    isolatedTestsAuthorized: true, maxSteps: 8, signal: AbortSignal.timeout(180_000)
  }, () => {});
  const receipts = store.workspaceEvidence(project.id, task.id);
  const fullPass = receipts.some(entry => entry.kind === 'test' && entry.success && entry.complete);
  const calls = Number(store.db.prepare('SELECT COUNT(*) AS n FROM tool_effects WHERE task_id=?').get(task.id)?.n);
  console.log(JSON.stringify({ evidence: 'live-local-model', state: result?.state, fullPass, toolEffects: calls }));
  assert.equal(result?.state, 'verifying', 'Local agent did not report a verified test run.');
  assert.equal(fullPass, true, 'A complete real container test receipt is required.');
} finally {
  if (previous === undefined) delete process.env.ECHA_WORKSPACE_ROOT; else process.env.ECHA_WORKSPACE_ROOT = previous;
  registry.dispose(); store.close();
  await rm(root, { recursive: true, force: true, maxRetries: 4, retryDelay: 200 });
}
