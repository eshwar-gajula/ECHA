import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { test } from 'node:test';
import { serve } from '@hono/node-server';
import { createApi } from '../src/api.js';
import { CliError, cliConfig, EchaCliClient, projectPath } from '../src/cli-client.js';
import type { ModelRegistry } from '../src/models.js';
import { Store } from '../src/storage.js';

const token = 'cli-integration-test-token-at-least-32';
const config = cliConfig({ ECHA_API_TOKEN: token });

test('CLI restricts credentials to loopback origins and rejects unsafe project paths', () => {
  assert.equal(config.baseUrl, 'http://127.0.0.1:8766');
  for (const url of ['https://localhost:8766', 'http://example.com', 'http://localhost/path', 'http://user:pass@localhost', 'http://localhost/?secret=x']) {
    assert.throws(() => cliConfig({ ECHA_API_URL: url, ECHA_API_TOKEN: token }), CliError);
  }
  assert.throws(() => cliConfig({ ECHA_API_TOKEN: 'short' }), CliError);
  for (const id of ['..', '.', 'a/b', 'a\\b', '\n']) assert.throws(() => projectPath(id), CliError);
  assert.equal(projectPath('project one'), '/v1/projects/project%20one');
});

test('CLI talks to the real API, scopes tasks, and persists a completed streamed conversation', async () => {
  const store = new Store(':memory:');
  const registry = { streamChat: async () => new Response('data: {"choices":[{"delta":{"content":"Hello "}}]}\n\n' +
    'data: {"choices":[{"delta":{"content":"world"}}]}\n\ndata: [DONE]\n\n', { headers: { 'content-type': 'text/event-stream' } })
  } as unknown as ModelRegistry;
  const app = createApi(store, token, registry);
  const fetcher: typeof fetch = async (input, init) => app.request(String(input), init);
  try {
    const project = store.createProject('CLI project');
    const other = store.createProject('Other');
    const cli = new EchaCliClient(config, fetcher);
    assert.equal((await cli.health() as { status: string }).status, 'ok');
    assert.equal((await cli.projects() as { projects: unknown[] }).projects.length, 2);
    await cli.createTask(project.id, 'Inspect release');
    assert.equal((await cli.tasks(project.id) as { tasks: unknown[] }).tasks.length, 1);
    assert.equal((await cli.tasks(other.id) as { tasks: unknown[] }).tasks.length, 0);
    let output = '';
    await cli.chat(project.id, 'Say hello', delta => { output += delta; });
    assert.equal(output, 'Hello world');
    const conversation = store.listConversations(project.id)[0]!;
    const messages = store.listMessages(project.id, conversation.id);
    assert.deepEqual(messages?.map(message => message.content), ['Say hello', 'Hello world']);
    const sessions = await cli.conversations(project.id) as { conversations: Array<{ id: string }> };
    assert.equal(sessions.conversations[0]?.id, conversation.id);
    const branch = await cli.branch(project.id, conversation.id, 'Independent branch') as { id: string; parentId: string };
    assert.equal(branch.parentId, conversation.id);
    const copied = await cli.messages(project.id, branch.id) as { messages: Array<{ content: string }> };
    assert.deepEqual(copied.messages.map(message => message.content), ['Say hello', 'Hello world']);
    let resumed = '';
    await cli.chat(project.id, 'Continue', delta => { resumed += delta; }, undefined, branch.id);
    assert.equal(resumed, 'Hello world');
    assert.deepEqual(store.listMessages(project.id, branch.id)?.map(message => message.content),
      ['Say hello', 'Hello world', 'Continue', 'Hello world']);
    assert.equal(store.listMessages(project.id, conversation.id)?.length, 2, 'the parent remains unchanged');
    await assert.rejects(cli.chat(other.id, 'Cross project', () => {}, undefined, branch.id), /not found in this project/u);
    await assert.rejects(cli.branch(other.id, branch.id, 'Wrong project'), /HTTP 404/u);
  } finally { app.dispose(); store.close(); }
});

test('CLI errors do not echo tokens, provider response bodies, or arbitrary server codes', async () => {
  const cli = new EchaCliClient(config, async (_input, init) => {
    assert.equal(init?.redirect, 'error');
    return Response.json({ error: `SECRET_${token}` }, { status: 401 });
  });
  await assert.rejects(cli.projects(), error => error instanceof CliError && error.message === 'ECHA returned HTTP 401.');
  const offline = new EchaCliClient(config, async () => { throw new Error(token); });
  await assert.rejects(offline.health(), error => error instanceof CliError && !error.message.includes(token));
});

test('CLI never saves a partial streamed answer', async () => {
  const requests: string[] = [];
  const cli = new EchaCliClient(config, async input => {
    const path = new URL(String(input)).pathname; requests.push(path);
    if (path === '/v1/chat/stream') return new Response('data: {"choices":[{"delta":{"content":"partial"}}]}\n\n',
      { headers: { 'content-type': 'text/event-stream' } });
    return Response.json({ id: path.endsWith('/messages') ? 'message' : 'conversation' });
  });
  await assert.rejects(cli.chat('project', 'Hello', () => {}), /did not complete/u);
  assert.equal(requests.filter(path => path.endsWith('/messages')).length, 1);
});

test('CLI task actions use revision guards and cancel through the backend stop endpoint', async () => {
  const store = new Store(':memory:');
  const app = createApi(store, token);
  const fetcher: typeof fetch = async (input, init) => app.request(String(input), init);
  try {
    const project = store.createProject('Task actions');
    const other = store.createProject('Other');
    const task = store.createTask(project.id, 'Review');
    const cli = new EchaCliClient(config, fetcher);
    assert.equal((await cli.task(project.id, task.id) as { state: string }).state, 'queued');
    assert.equal((await cli.taskAction(project.id, task.id, 'pause') as { state: string }).state, 'paused');
    await assert.rejects(cli.taskAction(project.id, task.id, 'pause'), /Only queued/u);
    assert.equal((await cli.taskAction(project.id, task.id, 'resume') as { state: string }).state, 'queued');
    const cancellation = await cli.taskAction(project.id, task.id, 'cancel') as { task: { state: string }; cancellationRequested: boolean };
    assert.equal(cancellation.task.state, 'cancelled');
    assert.equal(cancellation.cancellationRequested, false);
    await assert.rejects(cli.taskAction(project.id, task.id, 'resume'), /Only paused/u);
    await assert.rejects(cli.taskAction(project.id, task.id, 'cancel'), /already stopped/u);
    await assert.rejects(cli.task(other.id, task.id), /HTTP 404/u);
    assert.throws(() => cli.task(project.id, '../cancel-run'), CliError);
  } finally { app.dispose(); store.close(); }
});

test('CLI pause surfaces revision conflicts without retrying a changed task', async () => {
  const calls: string[] = [];
  const cli = new EchaCliClient(config, async (input, init) => {
    const path = new URL(String(input)).pathname; calls.push(path);
    if (path.endsWith('/transition')) {
      assert.deepEqual(JSON.parse(String(init?.body)), { state: 'paused', revision: 7 });
      return Response.json({ error: 'REVISION_CONFLICT' }, { status: 409 });
    }
    return Response.json({ id: 'task', projectId: 'project', state: 'queued', revision: 7 });
  });
  await assert.rejects(cli.taskAction('project', 'task', 'pause'), /REVISION_CONFLICT/u);
  assert.equal(calls.length, 2);
});

test('CLI executable reads authenticated project data over a real loopback HTTP connection', async () => {
  const store = new Store(':memory:');
  const project = store.createProject('Socket test');
  const app = createApi(store, token);
  const server = serve({ fetch: app.fetch, hostname: '127.0.0.1', port: 0 });
  try {
    if (!server.listening) await new Promise<void>((resolve, reject) => { server.once('listening', resolve); server.once('error', reject); });
    const address = server.address();
    assert.ok(address && typeof address !== 'string');
    const result = await new Promise<{ code: number | null; stdout: string; stderr: string }>((resolve, reject) => {
      const child = spawn(process.execPath, ['--import', 'tsx', 'src/cli.ts', 'projects'], {
        env: { ...process.env, ECHA_API_TOKEN: token, ECHA_API_URL: `http://127.0.0.1:${address.port}` },
        stdio: ['ignore', 'pipe', 'pipe']
      });
      let stdout = '', stderr = '';
      child.stdout.on('data', chunk => { stdout += String(chunk); });
      child.stderr.on('data', chunk => { stderr += String(chunk); });
      child.once('error', reject);
      child.once('close', code => resolve({ code, stdout, stderr }));
    });
    assert.equal(result.code, 0, result.stderr);
    assert.equal((JSON.parse(result.stdout) as { projects: Array<{ id: string }> }).projects[0]?.id, project.id);
    assert.ok(!`${result.stdout}${result.stderr}`.includes(token));
  } finally {
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    app.dispose(); store.close();
  }
});
