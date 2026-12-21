import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createApi } from '../src/api.js';
import { Harness } from '../src/harness.js';
import { ModelRegistry } from '../src/models.js';
import { Store } from '../src/storage.js';

test('persistent personal agent executes with the bound project skill after SQLite restart', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'echa-agent-skill-journey-'));
  const workspace = join(directory, 'workspace');
  const database = join(directory, 'echa.db');
  const skillDirectory = join(workspace, '.echa', 'skills', 'release-review');
  mkdirSync(skillDirectory, { recursive: true });
  writeFileSync(join(skillDirectory, 'SKILL.md'), '---\nname: release-review\ndescription: Release evidence review\nversion: 1.0.0\nactivation-keywords: [release evidence]\n---\nPROJECT-RELEASE-SKILL-MARKER');
  const oldRoot = process.env.ECHA_WORKSPACE_ROOT;
  process.env.ECHA_WORKSPACE_ROOT = directory;
  let store: Store | undefined = new Store(database);
  let app: ReturnType<typeof createApi> | undefined;
  let calls = 0;
  // Controlled inference verifies the prompt and tool integration without a live model.
  const models = new ModelRegistry([{ id: 'local', kind: 'local', baseUrl: 'http://127.0.0.1:11411/v1' }],
    (async (input, init) => {
      if (String(input).endsWith('/models')) return Response.json({ data: [{ id: 'fixture-model', capabilities: ['chat', 'tools'] }] });
      assert.ok(String(input).startsWith('http://127.0.0.1:11411/'));
      calls++;
      const body = JSON.parse(String(init?.body)) as { messages: Array<{ content: string }>; tools?: unknown[] };
      const context = JSON.stringify(body.messages);
      assert.match(context, /PERSONAL-RELEASE-INSTRUCTIONS/u);
      assert.match(context, /PROJECT-RELEASE-SKILL-MARKER/u);
      assert.doesNotMatch(context, /FOREIGN-AGENT-INSTRUCTIONS/u);
      assert.ok(body.tools?.length);
      return Response.json({ choices: [{ message: { tool_calls: [{ type: 'function', function: {
        name: 'task_recordCompletion', arguments: '{"evidence":"Reviewed release evidence using the project skill."}'
      } }] } }] });
    }) as typeof fetch);
  const token = 'personal-agent-skill-journey-test-token-0000';
  const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
  const request = async (path: string, method = 'GET', body?: unknown) => {
    const result = await app!.request(path, { method, headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    return result;
  };
  const json = async (response: Response, status: number): Promise<any> => {
    assert.equal(response.status, status, await response.clone().text());
    return response.json();
  };
  try {
    app = createApi(store, token, models, undefined, new Harness(store, models, directory));
    const project = await json(await request('/v1/projects', 'POST', { name: 'Release' }), 201);
    const other = await json(await request('/v1/projects', 'POST', { name: 'Foreign' }), 201);
    const root = `/v1/projects/${project.id}`;
    await json(await request(`${root}/knowledge/sync`, 'POST', { workspaceRoot: workspace }), 200);
    const { agent } = await json(await request(`${root}/personal-agents`, 'POST', {
      name: 'Release helper', goal: 'Review releases', instructions: 'PERSONAL-RELEASE-INSTRUCTIONS', privacy: 'local-only'
    }), 201);
    await json(await request(`/v1/projects/${other.id}/personal-agents`, 'POST', {
      name: 'Foreign helper', goal: 'Private', instructions: 'FOREIGN-AGENT-INSTRUCTIONS'
    }), 201);
    const { task } = await json(await request(`${root}/personal-agents/${agent.id}/tasks`, 'POST', {
      objective: 'Review release evidence for the next release.'
    }), 201);
    assert.equal((await request(`/v1/projects/${other.id}/personal-agents/${agent.id}/tasks`)).status, 404);
    app.dispose(); app = undefined; store.close(); store = undefined;
    store = new Store(database);
    const harness = new Harness(store, models, directory);
    app = createApi(store, token, models, undefined, harness);
    assert.equal((await json(await request(`${root}/personal-agents/${agent.id}`), 200)).agent.name, 'Release helper');
    const run = await json(await request(`${root}/tasks/run-next`, 'POST', {
      privacy: 'local-only', taskId: task.id, workspaceRoot: workspace
    }), 200);
    assert.equal(run.state, 'verifying', run.evidence);
    assert.equal(calls, 1);
    assert.equal(store.listPersonalAgentTasks(project.id, agent.id)?.find(item => item.id === task.id)
      ?.personalAgentContextSnapshot?.instructions, 'PERSONAL-RELEASE-INSTRUCTIONS');
    assert.ok(store.events(project.id).some(event => event.type === 'tool.finished'));
  } finally {
    app?.dispose(); store?.close();
    if (oldRoot === undefined) delete process.env.ECHA_WORKSPACE_ROOT; else process.env.ECHA_WORKSPACE_ROOT = oldRoot;
    rmSync(directory, { recursive: true, force: true });
  }
});
