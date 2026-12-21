import { DATABASE_SCHEMA_VERSION } from '../src/schema-version.js';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { createApi } from '../src/api.js';
import { Harness } from '../src/harness.js';
import { ModelRegistry } from '../src/models.js';
import { Store } from '../src/storage.js';

const token = 'test-token-which-is-longer-than-thirty-two-characters';

type ChatRequest = { messages: Array<{ role: string; content: string }>; tools?: Array<{ function?: { name?: string } }> };

function registryFor(reply: (request: ChatRequest, call: number) => Response) {
  const requests: ChatRequest[] = [];
  let calls = 0;
  const registry = new ModelRegistry([{ id: 'local', kind: 'local', baseUrl: 'http://127.0.0.1:11411/v1' }],
    (async (input: string | URL | Request, init?: RequestInit) => {
      if (String(input).endsWith('/models')) return Response.json({ data: [{ id: 'question-local-model', capabilities: ['chat', 'tools'] }] });
      const request = input instanceof Request ? input : new Request(input, init);
      const body = await request.json() as ChatRequest;
      requests.push(body);
      return reply(body, ++calls);
    }) as typeof fetch);
  return { registry, requests };
}

function toolReply(name: string, args: Record<string, unknown>) {
  return Response.json({ choices: [{ message: { tool_calls: [{ type: 'function', function: {
    name, arguments: JSON.stringify(args)
  } }] } }] });
}

function authHeaders(extra: Record<string, string> = {}) {
  return { authorization: `Bearer ${token}`, 'content-type': 'application/json', ...extra };
}

test('agent clarification pauses one exact task, accepts one idempotent answer, and resumes with scoped untrusted context', async () => {
  const store = new Store(':memory:');
  let app: ReturnType<typeof createApi> | undefined;
  try {
    const project = store.createProject('Clarification project');
    const task = store.createTask(project.id, 'Choose a safe release branch');
    const otherProject = store.createProject('Isolated project');
    const otherTask = store.createTask(otherProject.id, 'Summarize unrelated notes');
    const questionText = 'Which release branch should I use?';
    const answerText = 'Use stable; keep my private rollout detail out of other tasks.';
    const { registry, requests } = registryFor((request, call) => {
      if (call === 1) {
        assert.ok(request.tools?.some(tool => tool.function?.name === 'task_askUser'));
        return toolReply('task_askUser', { question: questionText });
      }
      if (call === 2) {
        const answerContext = request.messages.find(message => message.role === 'user' && message.content.includes('clarification questions and answers'));
        assert.ok(answerContext?.content.includes(questionText));
        assert.ok(answerContext?.content.includes(answerText));
        return toolReply('task_recordCompletion', { evidence: 'The selected stable branch is recorded for independent review.' });
      }
      assert.equal(call, 3);
      assert.ok(!request.messages.some(message => message.content.includes(answerText)),
        'the other project task cannot retrieve the first task answer');
      return toolReply('task_recordCompletion', { evidence: 'Unrelated notes are ready for independent review.' });
    });
    const harness = new Harness(store, registry);
    app = createApi(store, token, undefined, undefined, harness);

    const runEvents: string[] = [];
    const waiting = await harness.runNext(project.id, { privacy: 'local-only', taskId: task.id }, event => runEvents.push(event.type));
    assert.equal(waiting?.state, 'waiting');
    assert.deepEqual(runEvents, ['task.started', 'task.waiting']);
    assert.equal(requests.length, 1, 'asking a question stops the model loop immediately');
    assert.deepEqual(requests[0]?.tools?.map(tool => tool.function?.name), ['task_askUser', 'task_recordCompletion']);

    const inboxResponse = await app.request(`/v1/projects/${project.id}/inbox`, { headers: authHeaders() });
    assert.equal(inboxResponse.status, 200);
    const inbox = await inboxResponse.json() as { items: Array<Record<string, unknown>> };
    const question = inbox.items.find(item => item.kind === 'agent-question');
    assert.ok(question);
    assert.equal(question.question, questionText);
    assert.equal(question.state, 'open');
    assert.equal('idempotencyKey' in question, false);
    assert.equal('answerHash' in question, false);

    const unauthenticated = await app.request(`/v1/projects/${project.id}/tasks/${task.id}/questions/${question.id}/answer`, {
      method: 'POST', headers: { 'content-type': 'application/json', 'idempotency-key': 'unauthenticated-key' },
      body: JSON.stringify({ answer: answerText, revision: question.revision })
    });
    assert.equal(unauthenticated.status, 401);

    const invalidAnswer = await app.request(`/v1/projects/${project.id}/tasks/${task.id}/questions/${question.id}/answer`, {
      method: 'POST', headers: authHeaders({ 'idempotency-key': 'invalid-answer-key' }),
      body: JSON.stringify({ answer: '   ', revision: question.revision })
    });
    assert.equal(invalidAnswer.status, 400);

    const wrongProject = await app.request(`/v1/projects/${otherProject.id}/tasks/${task.id}/questions/${question.id}/answer`, {
      method: 'POST', headers: authHeaders({ 'idempotency-key': 'wrong-project-key' }),
      body: JSON.stringify({ answer: answerText, revision: question.revision })
    });
    assert.equal(wrongProject.status, 404);
    const wrongTask = await app.request(`/v1/projects/${project.id}/tasks/${otherTask.id}/questions/${question.id}/answer`, {
      method: 'POST', headers: authHeaders({ 'idempotency-key': 'wrong-task-key' }),
      body: JSON.stringify({ answer: answerText, revision: question.revision })
    });
    assert.equal(wrongTask.status, 404);

    const answerPath = `/v1/projects/${project.id}/tasks/${task.id}/questions/${question.id}/answer`;
    const answerRequest = () => app!.request(answerPath, { method: 'POST',
      headers: authHeaders({ 'idempotency-key': 'stable-answer-retry-key' }),
      body: JSON.stringify({ answer: answerText, revision: question.revision }) });
    const responses = await Promise.all([answerRequest(), answerRequest()]);
    assert.deepEqual(responses.map(response => response.status), [200, 200]);
    const answerResults = await Promise.all(responses.map(response => response.json() as Promise<{
      question: Record<string, unknown>; task: { state: string }; replayed: boolean;
    }>));
    assert.deepEqual(answerResults.map(result => result.replayed).sort(), [false, true]);
    assert.ok(answerResults.every(result => result.task.state === 'queued' && result.question.state === 'answered'));
    assert.ok(answerResults.every(result => !('idempotencyKey' in result.question) && !('answerHash' in result.question)));
    const conflictingReplay = await app.request(answerPath, { method: 'POST',
      headers: authHeaders({ 'idempotency-key': 'stable-answer-retry-key' }),
      body: JSON.stringify({ answer: 'A different answer.', revision: question.revision }) });
    assert.equal(conflictingReplay.status, 409);
    assert.deepEqual(store.listAnsweredTaskQuestions(project.id, task.id).map(item => ({ ...item })), [{ question: questionText, answer: answerText }]);
    assert.deepEqual(store.listAnsweredTaskQuestions(otherProject.id, otherTask.id), []);

    const answerEvents = store.events(project.id).filter(event => event.type === 'task.question-created' || event.type === 'task.question-answered');
    assert.equal(answerEvents.length, 2);
    assert.ok(answerEvents.every(event => !JSON.stringify(event.payload).includes(questionText) && !JSON.stringify(event.payload).includes(answerText)),
      'activity events contain identifiers and state only, never the private question or answer text');

    const resumed = await harness.runNext(project.id, { privacy: 'local-only', taskId: task.id }, () => {});
    assert.equal(resumed?.state, 'verifying');
    const unrelated = await harness.runNext(otherProject.id, { privacy: 'local-only', taskId: otherTask.id }, () => {});
    assert.equal(unrelated?.state, 'verifying');
    assert.equal(requests.length, 3);
  } finally { app?.dispose(); store.close(); }
});

test('dismissing an agent clarification blocks the task and is safe to replay', async () => {
  const store = new Store(':memory:');
  let app: ReturnType<typeof createApi> | undefined;
  try {
    const project = store.createProject('Dismiss clarification');
    const task = store.createTask(project.id, 'Wait for a user decision');
    const { registry } = registryFor(() => toolReply('task_askUser', { question: 'Should I proceed with the reversible update?' }));
    const harness = new Harness(store, registry);
    app = createApi(store, token, undefined, undefined, harness);
    assert.equal((await harness.runNext(project.id, { privacy: 'local-only', taskId: task.id }, () => {}))?.state, 'waiting');
    const inbox = await (await app.request(`/v1/projects/${project.id}/inbox`, { headers: authHeaders() })).json() as {
      items: Array<{ id: string; kind: string; revision: number }>;
    };
    const question = inbox.items.find(item => item.kind === 'agent-question')!;
    const path = `/v1/projects/${project.id}/tasks/${task.id}/questions/${question.id}/dismiss`;
    const dismiss = () => app!.request(path, { method: 'POST', headers: authHeaders(), body: JSON.stringify({ revision: question.revision }) });
    const first = await dismiss();
    assert.equal(first.status, 200);
    const result = await first.json() as { question: { state: string }; task: { state: string }; replayed: boolean };
    assert.deepEqual([result.question.state, result.task.state, result.replayed], ['dismissed', 'blocked', false]);
    const repeated = await dismiss();
    assert.equal(repeated.status, 200);
    assert.equal((await repeated.json() as { replayed: boolean }).replayed, true);
  } finally { app?.dispose(); store.close(); }
});

test('agent-question schema migration upgrades version 52 without losing project tasks', () => {
  const directory = mkdtempSync(join(tmpdir(), 'echa-agent-question-migration-'));
  const path = join(directory, 'store.db');
  try {
    const original = new Store(path);
    const project = original.createProject('Preserve existing data');
    const task = original.createTask(project.id, 'Existing task survives migration');
    original.close();

    const oldSchema = new DatabaseSync(path);
    oldSchema.exec('DROP TRIGGER IF EXISTS memory_semantic_invalidate; DROP TRIGGER IF EXISTS memory_semantic_conversation_privacy; DROP TRIGGER IF EXISTS memory_semantic_message_delete; DROP TABLE IF EXISTS memory_semantic_vectors; DROP INDEX IF EXISTS memories_project_id_unique; DROP TABLE agent_questions; PRAGMA user_version=52;');
    oldSchema.close();

    const migrated = new Store(path);
    try {
      assert.equal(migrated.getProject(project.id)?.name, 'Preserve existing data');
      assert.equal(migrated.getTask(project.id, task.id)?.objective, 'Existing task survives migration');
      const database = new DatabaseSync(path);
      try {
        assert.equal(Number(database.prepare('PRAGMA user_version').get()?.user_version), DATABASE_SCHEMA_VERSION);
        assert.equal(database.prepare("SELECT 1 AS present FROM sqlite_master WHERE type='table' AND name='agent_questions'").get()?.present, 1);
        assert.deepEqual(database.prepare('PRAGMA foreign_key_check').all(), []);
      } finally { database.close(); }
    } finally { migrated.close(); }
  } finally { rmSync(directory, { recursive: true, force: true }); }
});
