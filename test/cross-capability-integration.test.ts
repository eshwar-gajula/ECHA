import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createApi } from '../src/api.js';
import { Harness } from '../src/harness.js';
import { ModelRegistry } from '../src/models.js';
import { loadNativeWorkspaceAddon } from '../src/native-workspace.js';
import { Store } from '../src/storage.js';

const token = randomBytes(32).toString('hex');
const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };

test('one conversation connects scoped memory, verified research, engineering execution and a saved artifact across restart', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'echa-cross-capability-'));
  const workspace = join(directory, 'workspace');
  const database = join(directory, 'echa.db');
  mkdirSync(workspace);
  const source = 'Release readiness: version 3.2.1 uses staged verification.\n';
  writeFileSync(join(workspace, 'release.md'), source);
  const previousRoot = process.env.ECHA_WORKSPACE_ROOT;
  process.env.ECHA_WORKSPACE_ROOT = directory;
  let store = new Store(database);
  let app: ReturnType<typeof createApi> | undefined;
  let chatCalls = 0;
  let toolCalls = 0;
  const registry = new ModelRegistry([
    { id: 'local', kind: 'local', baseUrl: 'http://127.0.0.1:11434/v1' },
    { id: 'cloud', kind: 'cloud-gateway', baseUrl: 'https://gateway.example/v1', apiKey: randomBytes(32).toString('hex') }
  ], (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    assert.ok(url.startsWith('http://127.0.0.1:11434/'), 'local-only must not contact the cloud');
    if (url.endsWith('/models')) return Response.json({ data: [{ id: 'fixture-model', capabilities: ['chat', 'tools'] }] });
    const body = JSON.parse(String(init?.body)) as { messages: Array<{ role: string; content: string }>; tools?: unknown[] };
    if (!body.tools) {
      chatCalls++;
      assert.ok(body.messages.some(message => message.role === 'user' && message.content.includes('staged verification')));
      assert.ok(body.messages.some(message => message.role === 'user' && message.content.includes('concise release notes')));
      assert.ok(body.messages.every(message => !message.content.includes('Private foreign release notes')));
      assert.ok(body.messages.some(message => message.role === 'user' && message.content.includes('[S1]')));
      return Response.json({ choices: [{ message: { role: 'assistant', content: 'Version 3.2.1 uses staged verification. [[ECHA-CITATION:S1]]' } }] });
    }
    toolCalls++;
    const name = toolCalls === 1 ? 'workspace_readText' : 'task_recordCompletion';
    const args = toolCalls === 1 ? { path: 'release.md' } : { evidence: 'Read release.md and confirmed version 3.2.1.' };
    if (toolCalls === 2) assert.ok(body.messages.some(message => message.role === 'tool' && message.content.includes('3.2.1')));
    return Response.json({ choices: [{ message: { role: 'assistant', tool_calls: [{ type: 'function',
      function: { name, arguments: JSON.stringify(args) } }] } }] });
  }) as typeof fetch);
  const request = async (path: string, method = 'GET', body?: unknown, key?: string) => app!.request(path, {
    method, headers: { ...headers, ...(key ? { 'idempotency-key': key } : {}) }, ...(body === undefined ? {} : { body: JSON.stringify(body) })
  });
  const json = async (response: Response, status: number): Promise<any> => {
    assert.equal(response.status, status, await response.clone().text());
    return response.json();
  };
  try {
    const harness = new Harness(store, registry, directory, undefined, undefined, loadNativeWorkspaceAddon());
    app = createApi(store, token, registry, undefined, harness);
    assert.equal((await app.request('/v1/projects')).status, 401);
    const project = await json(await request('/v1/projects', 'POST', { name: 'Release project' }), 201);
    const other = await json(await request('/v1/projects', 'POST', { name: 'Other project' }), 201);
    const root = `/v1/projects/${project.id}`;
    const otherRoot = `/v1/projects/${other.id}`;
    await json(await request(`${root}/memories`, 'POST', { content: 'Prefer concise release notes.' }), 201);
    await json(await request(`${otherRoot}/memories`, 'POST', { content: 'Private foreign release notes.' }), 201);
    await json(await request(`${root}/knowledge/sync`, 'POST', { workspaceRoot: workspace }), 200);
    const conversation = await json(await request(`${root}/conversations`, 'POST', { title: 'Release work', mode: 'research' }), 201);
    const user = await json(await request(`${root}/conversations/${conversation.id}/messages`, 'POST',
      { role: 'user', content: 'What do the release readiness notes say?' }), 201);
    const answer = await json(await request('/v1/chat', 'POST', { projectId: project.id, conversationId: conversation.id,
      privacy: 'local-only', messages: [{ role: 'user', content: user.content }] }), 200);
    assert.equal(chatCalls, 1);
    assert.equal(answer.citations.length, 1);
    assert.ok(answer.citationReceipt);
    const assistant = await json(await request(`${root}/conversations/${conversation.id}/messages`, 'POST', {
      role: 'assistant', content: answer.choices[0].message.content, citationReceipt: answer.citationReceipt
    }, 'answer-1'), 201);
    assert.equal(assistant.citations.length, 1);
    const artifact = (await json(await request(`${root}/artifacts/from-message`, 'POST', {
      conversationId: conversation.id, messageId: assistant.id
    }, 'artifact-1'), 201)).artifact;
    assert.equal(artifact.content, assistant.content);
    assert.equal((await request(`${otherRoot}/artifacts/${artifact.id}`)).status, 404);
    await json(await request(`${root}/conversations/${conversation.id}/mode`, 'PUT', { mode: 'engineering' }), 200);
    const instruction = await json(await request(`${root}/conversations/${conversation.id}/messages`, 'POST', {
      role: 'user', content: 'Inspect release.md and verify the release version.'
    }), 201);
    const task = await json(await request(`${root}/conversations/${conversation.id}/messages/${instruction.id}/engineering-task`,
      'POST', undefined, 'task-1'), 201);
    assert.equal(task.conversationId, conversation.id);
    assert.equal((await request(`${otherRoot}/tasks/run-next`, 'POST', { privacy: 'local-only', taskId: task.id })).status, 404);
    const run = await json(await request(`${root}/tasks/run-next`, 'POST', {
      privacy: 'local-only', taskId: task.id, workspaceRoot: workspace
    }), 200);
    assert.equal(run.state, 'verifying', run.evidence);
    assert.equal(toolCalls, 2);
    const claims = [{ kind: 'workspace.readText', path: 'release.md', sha256: createHash('sha256').update(source).digest('hex') }];
    const verified = await json(await request(`${root}/tasks/${task.id}/verify`, 'POST', { evidence: 'Re-read the exact release file and checked its hash.', claims }), 200);
    assert.equal(verified.state, 'completed', verified.evidence);
    assert.ok(store.events(project.id).some(event => event.type === 'conversation.task-linked'));
    assert.ok(store.events(project.id).filter(event => event.type === 'tool.finished').length >= 2);
    app.dispose(); app = undefined; store.close(); store = new Store(database);
    app = createApi(store, token, registry);
    const messages = await json(await request(`${root}/conversations/${conversation.id}/messages`), 200);
    assert.ok(messages.messages.some((message: { id: string; citations?: unknown[] }) => message.id === assistant.id && message.citations?.length === 1));
    assert.equal((await json(await request(`${root}/artifacts/${artifact.id}`), 200)).artifact.content, assistant.content);
    assert.equal(store.getTask(project.id, task.id)?.state, 'completed');
    const foreignMemories = (await json(await request(`${otherRoot}/memories/retrieve?q=release`), 200)).memories as Array<{ content: string }>;
    assert.ok(foreignMemories.length > 0);
    assert.ok(foreignMemories.every(memory => memory.content === 'Private foreign release notes.'));
    assert.deepEqual((await json(await request(`${otherRoot}/memories/retrieve?q=concise`), 200)).memories, []);
  } finally {
    app?.dispose(); store.close();
    if (previousRoot === undefined) delete process.env.ECHA_WORKSPACE_ROOT; else process.env.ECHA_WORKSPACE_ROOT = previousRoot;
    rmSync(directory, { recursive: true, force: true });
  }
});
