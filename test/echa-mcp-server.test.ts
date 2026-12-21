import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { Store } from '../src/storage.js';
import { createEchaMcpHttpServer, EchaMcpReader } from '../src/echa-mcp-server.js';

function fixture() {
  const directory = mkdtempSync(join(tmpdir(), 'echa-mcp-server-test-'));
  const database = join(directory, 'test.sqlite');
  const store = new Store(database);
  const project = store.createProject('Visible project');
  const other = store.createProject('Other project');
  store.createMemory(project.id, 'Visible memory 100%_literal', 'user');
  store.createMemory(project.id, ['password', 'private-password-value'].join('='), 'user');
  store.createMemory(other.id, 'Other project secret', 'user');
  store.createTask(project.id, 'Visible task');
  store.createTask(other.id, 'Other task');
  store.close();
  return { directory, database, project, other, cleanup: () => rmSync(directory, { recursive: true, force: true }) };
}

function value(result: Awaited<ReturnType<Client['callTool']>>) {
  assert.notEqual(result.isError, true);
  const content = result.content as Array<{ type: string; text?: string }>;
  assert.equal(content[0]?.type, 'text');
  return JSON.parse(content[0]!.text!);
}

test('official SDK stdio client discovers only approved tools and reads only its configured project', async () => {
  const f = fixture();
  const client = new Client({ name: 'interoperability-test', version: '1' });
  try {
    await client.connect(new StdioClientTransport({ command: process.execPath, args: ['--import', 'tsx',
      resolve('src/echa-mcp-main.ts'), '--database', f.database, '--project', f.project.id,
      '--allow', 'echa_project_get,echa_memory_search'], stderr: 'pipe' }));
    const tools = (await client.listTools()).tools;
    assert.deepEqual(tools.map(t => t.name).sort(), ['echa_memory_search', 'echa_project_get']);
    assert.ok(tools.every(t => t.annotations?.readOnlyHint === true));
    assert.equal(value(await client.callTool({ name: 'echa_project_get', arguments: {} })).id, f.project.id);
    const memories = value(await client.callTool({ name: 'echa_memory_search', arguments: {} })) as Array<{ content: string }>;
    assert.equal(memories.length, 2);
    assert.ok(memories.some(m => m.content === '[REDACTED]'));
    assert.ok(!JSON.stringify(memories).includes('Other project'));
    const literal = value(await client.callTool({ name: 'echa_memory_search', arguments: { query: '%_literal' } })) as unknown[];
    assert.equal(literal.length, 1);
    assert.equal((await client.callTool({ name: 'echa_tasks_list', arguments: {} })).isError, true);
    assert.equal((await client.callTool({ name: 'echa_memory_search', arguments: { projectId: f.other.id } })).isError, true);
  } finally { await client.close(); f.cleanup(); }
});

test('official SDK Streamable HTTP client authenticates each request and cannot select another scope', async () => {
  const f = fixture();
  const reader = new EchaMcpReader({ database: f.database, projectId: f.project.id, allowedTools: ['echa_tasks_list'] });
  const token = randomBytes(32).toString('base64url');
  const server = createEchaMcpHttpServer(reader, token);
  const client = new Client({ name: 'http-interoperability-test', version: '1' });
  try {
    server.listen(0, '127.0.0.1'); await once(server, 'listening');
    const address = server.address();
    assert.ok(address && typeof address !== 'string');
    const url = new URL(`http://127.0.0.1:${address.port}/mcp`);
    const request = { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' };
    assert.equal((await fetch(url, request)).status, 401);
    assert.equal((await fetch(url, { ...request, headers: { ...request.headers, Authorization: `Bearer ${token}`, Origin: 'https://example.com' } })).status, 403);
    await client.connect(new StreamableHTTPClientTransport(url, { requestInit: { headers: { Authorization: `Bearer ${token}` } } }));
    assert.deepEqual((await client.listTools()).tools.map(t => t.name), ['echa_tasks_list']);
    const tasks = value(await client.callTool({ name: 'echa_tasks_list', arguments: { limit: 1 } })) as Array<{ objective: string }>;
    assert.equal(tasks.length, 1); assert.equal(tasks[0]?.objective, 'Visible task');
    assert.equal((await client.callTool({ name: 'echa_tasks_list', arguments: { limit: 51 } })).isError, true);
  } finally {
    await client.close();
    await new Promise<void>((resolveClose, reject) => server.close(error => error ? reject(error) : resolveClose()));
    reader.close(); f.cleanup();
  }
});

test('configuration fails closed for missing projects, unknown permissions, relative paths and weak HTTP secrets', () => {
  const f = fixture();
  try {
    const config = { database: f.database, projectId: f.project.id, allowedTools: ['echa_project_get'] };
    assert.throws(() => new EchaMcpReader({ ...config, database: 'relative.sqlite' }));
    assert.throws(() => new EchaMcpReader({ ...config, projectId: 'missing' }));
    assert.throws(() => new EchaMcpReader({ ...config, allowedTools: [] }));
    assert.throws(() => new EchaMcpReader({ ...config, allowedTools: ['shell_execute'] }));
    const reader = new EchaMcpReader(config);
    try { assert.throws(() => createEchaMcpHttpServer(reader, 'short')); assert.throws(() => reader.tasks(1), /DENIED/u); }
    finally { reader.close(); }
  } finally { f.cleanup(); }
});

test('official stdio SDK client reads explicitly approved resources and prompts for one project', async () => {
  const f = fixture();
  const client = new Client({ name: 'resource-test', version: '1' });
  try {
    await client.connect(new StdioClientTransport({ command: process.execPath, args: ['--import', 'tsx',
      resolve('src/echa-mcp-main.ts'), '--database', f.database, '--project', f.project.id,
      '--allow', 'echa_project_get,echa_tasks_list', '--resources', 'project,tasks', '--prompts', 'project_brief,task_triage'], stderr: 'pipe' }));
    const resources = (await client.listResources()).resources;
    assert.deepEqual(resources.map(r => r.name).sort(), ['project', 'tasks']);
    assert.ok(resources.every(r => r.uri.startsWith(`echa://project/${f.project.id}/`)));
    const tasks = await client.readResource({ uri: `echa://project/${f.project.id}/tasks` });
    assert.match(JSON.stringify(tasks.contents), /Visible task/u);
    assert.doesNotMatch(JSON.stringify(tasks.contents), /Other task/u);
    await assert.rejects(client.readResource({ uri: `echa://project/${f.other.id}/tasks` }));
    await assert.rejects(client.readResource({ uri: `echa://project/${f.project.id}/memories` }));
    assert.deepEqual((await client.listPrompts()).prompts.map(p => p.name).sort(), ['project_brief', 'task_triage']);
    const prompt = await client.getPrompt({ name: 'task_triage' });
    assert.match(JSON.stringify(prompt.messages), /Visible task/u);
    assert.doesNotMatch(JSON.stringify(prompt.messages), /Other task/u);
    await assert.rejects(client.getPrompt({ name: 'unapproved' }));
  } finally { await client.close(); f.cleanup(); }
});

test('official HTTP SDK client reads approved memory resource with redaction', async () => {
  const f = fixture();
  const reader = new EchaMcpReader({ database: f.database, projectId: f.project.id, allowedTools: ['echa_memory_search'], allowedResources: ['memories'] });
  const token = randomBytes(32).toString('base64url'), server = createEchaMcpHttpServer(reader, token);
  const client = new Client({ name: 'resource-http-test', version: '1' });
  try {
    server.listen(0, '127.0.0.1'); await once(server, 'listening');
    const address = server.address(); assert.ok(address && typeof address !== 'string');
    await client.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${address.port}/mcp`), {
      requestInit: { headers: { Authorization: `Bearer ${token}` } }
    }));
    assert.deepEqual((await client.listResources()).resources.map(r => r.name), ['memories']);
    const contents = JSON.stringify((await client.readResource({ uri: `echa://project/${f.project.id}/memories` })).contents);
    assert.match(contents, /Visible memory|REDACTED/u);
    assert.match(contents, /REDACTED/u);
    assert.doesNotMatch(contents, /private-password-value|Other project secret/u);
    await assert.rejects(client.readResource({ uri: `echa://project/${f.other.id}/memories` }));
  } finally {
    await client.close();
    await new Promise<void>((resolveClose, reject) => server.close(error => error ? reject(error) : resolveClose()));
    reader.close(); f.cleanup();
  }
});

test('resource and prompt permissions require their corresponding tool permission', () => {
  const f = fixture();
  try {
    const base = { database: f.database, projectId: f.project.id, allowedTools: ['echa_project_get'] };
    assert.throws(() => new EchaMcpReader({ ...base, allowedResources: ['tasks'] }));
    assert.throws(() => new EchaMcpReader({ ...base, allowedPrompts: ['task_triage'] }));
    assert.throws(() => new EchaMcpReader({ ...base, allowedResources: ['project', 'project'] }));
    assert.throws(() => new EchaMcpReader({ ...base, allowedPrompts: ['unknown'] }));
  } finally { f.cleanup(); }
});
