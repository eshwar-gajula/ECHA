import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createApi } from '../src/api.js';
import { Harness, type RunOptions } from '../src/harness.js';
import { ModelRegistry } from '../src/models.js';
import { Store } from '../src/storage.js';

test('reviewed voice runs require an exact local native task and reject additional authority', async () => {
  const store = new Store(':memory:');
  const registry = new ModelRegistry([{ id: 'local', kind: 'local', baseUrl: 'http://127.0.0.1:11411/v1' }],
    (async () => { throw new Error('Provider must not be called'); }) as typeof fetch);
  const harness = new Harness(store, registry);
  const token = 'reviewed-voice-test-token-long-enough';
  const app = createApi(store, token, registry, undefined, harness);
  const project = store.createProject('Voice scope');
  const task = store.createTask(project.id, 'Summarize the request.');
  const base = { reviewedVoiceRun: true, privacy: 'local-only', taskId: task.id };
  const post = (body: unknown) => app.request(`/v1/projects/${project.id}/tasks/run-next`, {
    method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify(body)
  });
  try {
    for (const patch of [
      { privacy: 'cloud-assisted' }, { taskId: '' }, { engine: 'codex-app-server' },
      { workspaceRoot: '' }, { workspaceIdentity: {} }, { pluginSkill: {} }, { approvalId: 'approval' },
      { browserUrl: 'http://127.0.0.1/' }, { browserAction: {} }, { browserScreenshotConsent: false },
      { browserUpload: {} }, { recoveryPacketId: 'packet' }, { synthesisPacketId: 'packet' },
      { securityReviewAuthorized: false }, { supervisorRunId: 'run' }, { background: true }, { unknown: true }
    ]) {
      const response = await post({ ...base, ...patch });
      assert.equal(response.status, 400, JSON.stringify(patch));
      assert.equal((await response.json() as { error: string }).error, 'REVIEWED_VOICE_RUN_SCOPE_INVALID');
    }
    assert.equal((await post({ ...base, reviewedVoiceRun: 'true' })).status, 400);
    assert.equal((await post({ ...base, taskId: undefined })).status, 400);
    assert.equal(store.getTask(project.id, task.id)?.state, 'queued');
    for (const patch of [{ privacy: 'cloud-assisted' }, { workspaceRoot: '' }, { background: false },
      { pluginSkill: { pluginId: 'p', skillId: 's' } }, { securityReviewAuthorized: false },
      { browserScreenshotConsent: false }, { supervisorRunId: 'run' }]) {
      await assert.rejects(harness.runNext(project.id, { ...base, ...patch } as RunOptions, () => {}),
        /REVIEWED_VOICE_RUN_SCOPE_INVALID/);
    }
  } finally { store.close(); }
});

test('reviewed voice execution uses local inference without automatic skill or workspace tools', async () => {
  const store = new Store(':memory:');
  const requests: Array<{ tools: Array<{ function: { name: string } }> }> = [];
  const registry = new ModelRegistry([
    { id: 'local', kind: 'local', baseUrl: 'http://127.0.0.1:11411/v1' },
    { id: 'cloud', kind: 'cloud-gateway', baseUrl: 'https://cloud.example/v1', apiKey: 'fixture' }
  ], (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    assert.ok(url.startsWith('http://127.0.0.1:11411/'));
    if (url.endsWith('/models')) return Response.json({ data: [{ id: 'local-model', capabilities: ['chat', 'tools'] }] });
    requests.push(JSON.parse(String(init?.body)) as (typeof requests)[number]);
    return Response.json({ choices: [{ message: { tool_calls: [{ type: 'function', function: {
      name: 'task_recordCompletion', arguments: JSON.stringify({ evidence: 'The requested summary is ready for review.' })
    } }] } }] });
  }) as typeof fetch);
  const project = store.createProject('Voice execution');
  const task = store.createTask(project.id, 'Summarize research evidence.');
  let skillLookups = 0;
  const listPlugins = store.listProjectPlugins.bind(store);
  store.listProjectPlugins = (...args) => { skillLookups++; return listPlugins(...args); };
  try {
    const harness = new Harness(store, registry);
    const result = await harness.runNext(project.id, { privacy: 'local-only', taskId: task.id, reviewedVoiceRun: true, engine: 'native' }, () => {});
    assert.equal(result?.state, 'verifying');
    assert.equal(skillLookups, 0);
    assert.equal(requests.length, 1);
    assert.deepEqual(requests[0]!.tools.map(tool => tool.function.name), ['task_askUser', 'task_recordCompletion']);
  } finally { store.close(); }
});
