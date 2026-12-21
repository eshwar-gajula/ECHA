import assert from 'node:assert/strict';
import { test } from 'node:test';
import { randomUUID } from 'node:crypto';
import { createApi } from '../src/api.js';
import { Store } from '../src/storage.js';
import { personalAgentMemoryContext } from '../src/personal-agent-memory.js';
import { composeNativePrompt } from '../src/prompt-composition.js';

test('agent memory lifecycle is authenticated, scoped, and explicitly consented for cloud', async () => {
  const store = new Store(':memory:');
  const token = randomUUID();
  const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
  try {
    const project = store.createProject('Memory project'), other = store.createProject('Other project');
    const agent = store.createPersonalAgent(project.id, { name: 'First', goal: 'Review', privacy: 'cloud-assisted' });
    const second = store.createPersonalAgent(project.id, { name: 'Second', goal: 'Research' });
    const task = store.createPersonalAgentTask(project.id, agent.id, 'Review the project');
    const otherTask = store.createPersonalAgentTask(project.id, second.id, 'Research the project');
    const app = createApi(store, token);
    const url = `/v1/projects/${project.id}/personal-agents/${agent.id}/memory`;
    const post = (path: string, body: unknown) => app.request(path, { method: 'POST', headers, body: JSON.stringify(body) });
    assert.equal((await app.request(url)).status, 401);
    assert.equal((await post(url.replace(project.id, other.id), { content: 'test', cloudAllowed: false })).status, 404);
    assert.equal((await post(url, { content: '  ', cloudAllowed: false })).status, 400);
    assert.equal((await post(url, { content: ['-----BEGIN', 'PRIVATE KEY-----', 'fixture'].join(' '), cloudAllowed: true })).status, 400);
    const local = await (await post(url, { content: 'Local reference', cloudAllowed: false })).json() as { memory: { id: string } };
    assert.equal((await post(url, { content: 'Shared reference', cloudAllowed: true })).status, 201);
    assert.deepEqual(new Set(personalAgentMemoryContext(store.db, project.id, task.id, 'local-only')), new Set(['Local reference', 'Shared reference']));
    assert.deepEqual(personalAgentMemoryContext(store.db, project.id, task.id, 'cloud-assisted'), ['Shared reference']);
    assert.deepEqual(personalAgentMemoryContext(store.db, project.id, otherTask.id, 'local-only'), []);
    assert.deepEqual(personalAgentMemoryContext(store.db, other.id, task.id, 'local-only'), []);
    const prompt = composeNativePrompt({ policy: { hasPlan: false, hasRecoveryPacket: false, hasSynthesis: false }, objective: 'Review',
      answeredTaskQuestions: [], personalAgent: { name: 'First', goal: 'Review', personality: '', instructions: '' },
      personalAgentMemory: personalAgentMemoryContext(store.db, project.id, task.id, 'cloud-assisted') });
    assert.match(prompt.messages.at(-1)!.content, /Shared reference/u);
    assert.doesNotMatch(prompt.messages.at(-1)!.content, /Local reference/u);
    assert.equal((await app.request(`${url}/${local.memory.id}`, { method: 'DELETE', headers })).status, 200);
    assert.deepEqual(personalAgentMemoryContext(store.db, project.id, task.id, 'local-only'), ['Shared reference']);
    assert.equal((await app.request(`${url}/${local.memory.id}`, { method: 'DELETE', headers })).status, 404);
    const spec = await (await app.request('/v1/openapi.json', { headers })).json() as { paths: Record<string, unknown> };
    assert.ok(spec.paths['/v1/projects/{projectId}/personal-agents/{agentId}/memory']);
  } finally { store.close(); }
});
