import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createApi } from '../src/api.js';
import { Harness } from '../src/harness.js';
import { ModelRegistry } from '../src/models.js';
import { loadNativeWorkspaceAddon } from '../src/native-workspace.js';
import { Store } from '../src/storage.js';

// The provider is deterministic. Filesystem, approval, compilation and lint
// exercise the real application. This test does not establish model quality.
const addon = loadNativeWorkspaceAddon();
test('agent-created module requires approval and passes bounded compilation and lint', { skip: !addon }, async () => {
  const root = await mkdtemp(join(tmpdir(), 'echa-engineering-create-'));
  const previousRoot = process.env.ECHA_WORKSPACE_ROOT;
  const store = new Store(':memory:');
  let registry: ModelRegistry | undefined, app: ReturnType<typeof createApi> | undefined;
  try {
    process.env.ECHA_WORKSPACE_ROOT = root;
    const project = store.createProject('Create workflow'), task = store.createTask(project.id, 'Create the addition module');
    const content = 'export function add(a: number, b: number): number { return a + b; }\n';
    let turn = 0;
    registry = new ModelRegistry([{ id: 'local', kind: 'local', baseUrl: 'http://127.0.0.1:11411/v1' }],
      (async (input: string | URL | Request, init?: RequestInit) => {
        if (String(input).endsWith('/models')) return Response.json({ data: [{ id: 'local-model', capabilities: ['chat', 'tools'] }] });
        const request = input instanceof Request ? input : new Request(input, init);
        const body = await request.json() as { tools: Array<{ function: { name: string } }> };
        assert.ok(body.tools.some(tool => tool.function.name === 'workspace_proposeCreate'));
        const name = turn++ === 0 ? 'workspace_proposeCreate' : 'task_recordCompletion';
        const args = name === 'workspace_proposeCreate' ? { path: 'addition.ts', content } : { evidence: 'Addition module proposed for review.' };
        return Response.json({ choices: [{ message: { tool_calls: [{ type: 'function', function: { name, arguments: JSON.stringify(args) } }] } }] });
      }) as typeof fetch);
    const harness = new Harness(store, registry, root, undefined, undefined, addon!);
    const token = randomBytes(32).toString('hex');
    app = createApi(store, token, registry, undefined, harness);
    const result = await harness.runNext(project.id, { privacy: 'local-only', workspaceRoot: root, taskId: task.id }, () => {});
    assert.equal(result?.state, 'verifying', result?.evidence);
    const proposal = store.db.prepare('SELECT id FROM patch_proposals WHERE project_id=? AND task_id=?').get(project.id, task.id);
    assert.ok(proposal);
    const id = String(proposal.id), path = join(root, 'addition.ts');
    assert.equal(store.getPatchProposal(project.id, id)?.operation, 'create');
    await assert.rejects(readFile(path), { code: 'ENOENT' });
    const post = (path: string) => app!.request(`/v1/projects/${project.id}${path}`, {
      method: 'POST', headers: { authorization: `Bearer ${token}` }
    });
    assert.equal((await post(`/patch-proposals/${id}/apply`)).status, 409);
    assert.equal((await post(`/patch-proposals/${id}/approve`)).status, 201);
    assert.equal((await post(`/patch-proposals/${id}/apply`)).status, 200);
    assert.equal(await readFile(path, 'utf8'), content);
    const base = `/tasks/${task.id}/workspace`;
    const build = await post(base + '/build'), lint = await post(base + '/lint');
    assert.equal(build.status, 200); assert.equal(lint.status, 200);
    const built = await build.json() as { build: { success: boolean }; truncated: boolean; diagnostics: unknown[] };
    const linted = await lint.json() as { truncated: boolean; diagnostics: unknown[] };
    assert.equal(built.build.success, true); assert.equal(built.truncated, false); assert.deepEqual(built.diagnostics, []);
    assert.equal(linted.truncated, false); assert.deepEqual(linted.diagnostics, []);
    assert.ok(store.workspaceEvidence(project.id, task.id).some(e => e.kind === 'build' && e.success && e.complete));
    assert.ok(store.workspaceEvidence(project.id, task.id).some(e => e.kind === 'lint' && e.success && e.complete));
  } finally {
    app?.dispose(); registry?.dispose(); store.close();
    if (previousRoot === undefined) delete process.env.ECHA_WORKSPACE_ROOT; else process.env.ECHA_WORKSPACE_ROOT = previousRoot;
    await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});
