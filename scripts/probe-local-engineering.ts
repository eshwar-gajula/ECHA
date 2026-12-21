import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApi } from '../src/api.js';
import { Harness } from '../src/harness.js';
import { ModelRegistry } from '../src/models.js';
import { loadNativeWorkspaceAddon } from '../src/native-workspace.js';
import { Store } from '../src/storage.js';
import { applyWorkspaceExactEdits } from '../src/workspace-exact-edits.js';

// Explicit opt-in. Only the synthetic fixture is sent to a loopback model.
const endpoint = process.env.ECHA_PROBE_ENGINEERING_URL, model = process.env.ECHA_PROBE_ENGINEERING_MODEL;
if (!process.argv.includes('--run-local-engineering') || !endpoint || !model ||
    !/^http:\/\/(?:127\.0\.0\.1|\[::1\])(?::[1-9][0-9]{0,4})?\/?$/u.test(endpoint) ||
    !/^[A-Za-z0-9][A-Za-z0-9_.:/-]{0,255}$/u.test(model) || /(?:^|[:/-])cloud(?:$|[:/-])/iu.test(model)) {
  throw new Error('Explicit local engineering probe configuration required.');
}
const addon = loadNativeWorkspaceAddon();
if (!addon) throw new Error('Native workspace access is required.');
const multiEdit = process.argv.includes('--multi-edit');
let observedMultiEdit = false;
const observedCalls: string[] = [];
const observedErrors = new Set<string>();
const directory = await mkdtemp(join(tmpdir(), 'echa-engineering-probe-'));
const workspace = join(directory, 'workspace'), previousRoot = process.env.ECHA_WORKSPACE_ROOT;
const original = 'export function add(a: number, b: number): number { return a - b; }\n' +
  (multiEdit ? 'export function multiply(a: number, b: number): number { return a + b; }\n' : '');
const updated = 'export function add(a: number, b: number): number { return a + b; }\n' +
  (multiEdit ? 'export function multiply(a: number, b: number): number { return a * b; }\n' : '');
const testSource = "import test from 'node:test'; import assert from 'node:assert/strict'; import * as math from './math.ts'; test('arithmetic', () => { assert.equal(math.add(3, 4), 7); assert.equal(math.add(-2, 2), 0);" +
  (multiEdit ? ' assert.equal(math.multiply(3, 4), 12); assert.equal(math.multiply(-2, 2), -4);' : '') + ' });\n';
const hash = (text: string) => createHash('sha256').update(text).digest('hex');
const store = new Store(':memory:');
const registry = new ModelRegistry([{ id: 'ollama-custom', kind: 'local', baseUrl: endpoint.replace(/\/$/u, '') + '/v1' }],
  (async (input, init) => {
    const request = new Request(input, init), url = new URL(request.url);
    if (url.origin !== new URL(endpoint).origin || !['/v1/models', '/v1/chat/completions', '/api/show'].includes(url.pathname) ||
        url.search || url.username || url.password) throw new Error('PROBE_NETWORK_DENIED');
    if (url.pathname === '/api/show') {
      const body = await request.clone().json() as { model?: string };
      if (body.model !== model) throw new Error('PROBE_NETWORK_DENIED');
    }
    // This probe exercises the exact-edit path. Restrict the provider-visible
    // tools to the read, edit proposal and completion operations under test.
    let outbound = request;
    if (url.pathname === '/v1/chat/completions') {
      const body = await request.clone().json() as { model?: string; tools?: Array<{ function?: { name?: string } }> };
      if (body.model !== model || !Array.isArray(body.tools)) throw new Error('PROBE_NETWORK_DENIED');
      body.tools = body.tools.filter(tool => ['workspace_readText', 'workspace_proposeEdit', 'task_recordCompletion'].includes(tool.function?.name ?? ''));
      outbound = new Request(request, { body: JSON.stringify(body) });
      if (multiEdit) {
        const messages = (body as { messages?: Array<{ role?: string; content?: string }> }).messages ?? [];
        for (const message of messages) {
          if (message.role !== 'tool' || typeof message.content !== 'string') continue;
          try {
            const value = JSON.parse(message.content) as { error?: unknown };
            if (typeof value.error === 'string' && /^[A-Z_]{3,80}$/u.test(value.error)) observedErrors.add(value.error);
          } catch { /* Only bounded error codes are recorded. */ }
        }
      }
    }
    const response = await fetch(outbound, { redirect: 'error' });
    if (multiEdit && url.pathname === '/v1/chat/completions' && response.ok) {
      const completion = await response.clone().json() as { choices?: Array<{ message?: { tool_calls?: Array<{ function?: { name?: string; arguments?: string } }> } }> };
      for (const call of completion.choices?.[0]?.message?.tool_calls ?? []) {
        if (typeof call.function?.name === 'string' && /^[A-Za-z_]{1,80}$/u.test(call.function.name)) observedCalls.push(call.function.name);
        if (call.function?.name !== 'workspace_proposeEdit' || typeof call.function.arguments !== 'string') continue;
        try {
          const args = JSON.parse(call.function.arguments) as { path?: unknown; expectedSha256?: unknown; edits?: unknown };
          if (args.path === 'math.ts' && args.expectedSha256 === hash(original) && Array.isArray(args.edits) && args.edits.length >= 2 &&
              applyWorkspaceExactEdits(original, args.edits) === updated) observedMultiEdit = true;
        } catch { /* Invalid tool arguments do not count as multi-edit evidence. */ }
      }
    }
    if (url.pathname === '/v1/models' && response.ok) {
      const catalog = await response.json() as { data?: Array<{ id?: string }> };
      return Response.json({ data: Array.isArray(catalog.data) ? catalog.data.filter(entry => entry.id === model) : [] });
    }
    return response;
  }) as typeof fetch, { requestTimeoutMs: 90_000, probeTimeoutMs: 5000, maxRoutes: 1 });
const token = randomBytes(32).toString('hex'), headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
let app: ReturnType<typeof createApi> | undefined;
try {
  await mkdir(workspace);
  await writeFile(join(workspace, 'math.ts'), original, { flag: 'wx' });
  await writeFile(join(workspace, 'math.test.mjs'), testSource, { flag: 'wx' });
  process.env.ECHA_WORKSPACE_ROOT = workspace;
  const project = store.createProject('Synthetic engineering probe');
  const task = store.createTask(project.id, multiEdit
    ? 'Fix both arithmetic bugs in math.ts. Read math.ts using workspace_readText first to obtain its SHA-256. Then call workspace_proposeEdit with path math.ts, that expectedSha256, and an edits array of exactly two objects. First object: oldText is "export function add(a: number, b: number): number { return a - b; }" and newText is "export function add(a: number, b: number): number { return a + b; }". Second object: oldText is "export function multiply(a: number, b: number): number { return a + b; }" and newText is "export function multiply(a: number, b: number): number { return a * b; }". Both edits use the original file. Save the proposal for review, then call task_recordCompletion. Do not apply it yourself.'
    : 'Fix the addition bug in math.ts. Read math.ts using workspace_readText first to obtain its SHA-256. Then call workspace_proposeEdit with path math.ts, that expectedSha256, oldText "return a - b;" and newText "return a + b;". Supply only those exact text fragments, without Markdown or surrounding text. Preserve all other content. Save the proposal for review, then call task_recordCompletion. Do not apply the patch yourself.');
  const harness = new Harness(store, registry, workspace, undefined, undefined, addon);
  app = createApi(store, token, registry, undefined, harness);
  const run = () => harness.runNext(project.id, { privacy: 'local-only', model, providerId: 'ollama-custom',
    workspaceRoot: workspace, taskId: task.id, maxSteps: 12, signal: AbortSignal.timeout(240_000) }, () => {});
  let result = await run();
  let clarificationCount = 0;
  // Exercise the real Inbox response path with the same bounded fixture instructions.
  while (result?.state === 'waiting' && clarificationCount < 2) {
    const question = store.db.prepare("SELECT id,revision FROM agent_questions WHERE project_id=? AND task_id=? AND state='open'")
      .get(project.id, task.id) as { id: string; revision: number } | undefined;
    assert.ok(question, 'Waiting task must have an open question.');
    clarificationCount++;
    const answer = await app.request(`/v1/projects/${project.id}/tasks/${task.id}/questions/${question.id}/answer`, {
      method: 'POST', headers: { ...headers, 'idempotency-key': `fixture-answer-${clarificationCount}` },
      body: JSON.stringify({ revision: question.revision, answer: multiEdit
        ? 'The task is fully specified. Read math.ts and submit both exact replacements in one edits array, using the original function text for each. Record completion without applying.'
        : 'The task is fully specified. Read math.ts, propose only replacing return a - b; with return a + b;, then record completion. Do not apply it.' })
    });
    assert.equal(answer.status, 200);
    result = await run();
  }
  if (result?.state !== 'verifying') {
    if (result?.state === 'waiting') {
      const count = Number(store.db.prepare('SELECT count(*) AS n FROM patch_proposals WHERE project_id=? AND task_id=?').get(project.id, task.id)?.n);
      throw new Error(`ENGINEERING_AGENT_waiting_proposals_${count}`);
    }
    const category = result?.evidence?.match(/^Execution error: ([A-Z][A-Z0-9_]{2,80})(?:\s|$)/u)?.[1] ??
      result?.evidence?.match(/^(Step limit reached)/u)?.[1] ?? 'unclassified';
    const proposed = Number(store.db.prepare('SELECT count(*) AS n FROM patch_proposals WHERE project_id=? AND task_id=?').get(project.id, task.id)?.n);
    const reads = Number(store.db.prepare("SELECT count(*) AS n FROM tool_effects WHERE project_id=? AND task_id=? AND tool_id='workspace.readText' AND state='succeeded'").get(project.id, task.id)?.n);
    throw new Error(`ENGINEERING_AGENT_${result?.state ?? 'missing'}_${category}_proposals_${proposed}_reads_${reads}`);
  }
  const proposals = store.db.prepare('SELECT id FROM patch_proposals WHERE project_id=? AND task_id=?').all(project.id, task.id) as Array<{ id: string }>;
  assert.equal(proposals.length, 1, `Exactly one proposal is required. Calls: ${observedCalls.join(',')}; errors: ${[...observedErrors].join(',')}`);
  if (multiEdit) assert.equal(observedMultiEdit, true, 'The model must submit an edits array with multiple replacements.');
  const proposal = store.getPatchProposal(project.id, proposals[0]!.id)!;
  assert.equal(proposal.path, 'math.ts'); assert.equal(proposal.originalSha256, hash(original));
  if (proposal.updatedSha256 !== hash(updated)) {
    const row = store.db.prepare('SELECT new_content AS content FROM patch_proposals WHERE id=?').get(proposal.id) as { content: string };
    const category = row.content.trim() === updated.trim() ? 'whitespace' :
      row.content.includes(String.fromCharCode(96).repeat(3)) ? 'markdown-fence' :
      row.content.includes(updated.trim()) ? 'surrounding-content' :
      row.content.includes('return a + b;') ? 'modified-structure' : 'incorrect-replacement';
    throw new Error(`ENGINEERING_PROPOSAL_${category}`);
  }
  assert.equal(await readFile(join(workspace, 'math.ts'), 'utf8'), original, 'Proposal must not modify the file.');
  const base = `/v1/projects/${project.id}`, post = (path: string, body?: unknown) =>
    app!.request(base + path, { method: 'POST', headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  assert.equal((await post(`/patch-proposals/${proposal.id}/apply`)).status, 409);
  assert.equal((await post(`/patch-proposals/${proposal.id}/approve`)).status, 201);
  assert.equal((await post(`/patch-proposals/${proposal.id}/apply`)).status, 200);
  // Execute only the exact authored fixture and exact expected replacement.
  assert.equal(await readFile(join(workspace, 'math.ts'), 'utf8'), updated);
  assert.equal(await readFile(join(workspace, 'math.test.mjs'), 'utf8'), testSource);

  const lint = await post(`/tasks/${task.id}/workspace/lint`);
  assert.equal(lint.status, 200);
  const linted = await lint.json() as { diagnostics: unknown[]; truncated: boolean; filesChecked: number };
  assert.deepEqual(linted.diagnostics, []); assert.equal(linted.truncated, false); assert.equal(linted.filesChecked, 1);
  const build = await post(`/tasks/${task.id}/workspace/build`);
  assert.equal(build.status, 200);
  const built = await build.json() as { build?: { success: boolean }; diagnostics: unknown[]; truncated: boolean };
  assert.equal(built.build?.success, true); assert.equal(built.truncated, false);
  const isolated = await post(`/tasks/${task.id}/workspace/test`);
  assert.equal(isolated.status, 200, 'The pinned local Docker runner must be available.');
  const tested = await isolated.json() as { exitCode: number | null; complete: boolean; scope: string; truncated: boolean };
  assert.equal(tested.exitCode, 0); assert.equal(tested.complete, true); assert.equal(tested.scope, 'all'); assert.equal(tested.truncated, false);
  const entries = store.workspaceEvidence(project.id, task.id);
  const buildReceipt = entries.find(entry => entry.kind === 'build' && entry.success && entry.complete);
  const lintReceipt = entries.find(entry => entry.kind === 'lint' && entry.success && entry.complete);
  const testReceipt = entries.find(entry => entry.kind === 'test' && entry.success && entry.complete);
  assert.ok(buildReceipt && lintReceipt && testReceipt);
  const claims = store.getTaskWorkspaceCompletionClaims(project.id, task.id);
  const verified = await post(`/tasks/${task.id}/verify`, { evidence: 'The approved fixture patch passed isolated Node tests and bounded TypeScript build and lint.', claims,
    workspaceEvidenceIds: [buildReceipt.id, testReceipt.id, lintReceipt.id] });
  assert.equal(verified.status, 200);
  const final = await verified.json() as { state: string };
  assert.equal(final.state, 'completed', 'Independent verification must accept the current claimed files.');
  console.log(JSON.stringify({ passed: true, evidence: 'live-local-model', multiEdit, proposalReviewed: true, patchApplied: true,
    isolatedNodeTests: true, typescriptLint: true, typescriptBuild: true, independentReview: true, clarificationCount, isolatedContainerTests: true }));
} finally {
  if (previousRoot === undefined) delete process.env.ECHA_WORKSPACE_ROOT; else process.env.ECHA_WORKSPACE_ROOT = previousRoot;
  await app?.dispose(); registry.dispose(); store.close();
  await rm(directory, { recursive: true, force: true, maxRetries: 4, retryDelay: 200 });
}
