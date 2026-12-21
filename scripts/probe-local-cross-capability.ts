import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApi } from '../src/api.js';
import { ModelRegistry, localInferenceResource } from '../src/models.js';
import { ollamaGenerationEndpoint } from '../src/ollama-generation.js';
import { Store } from '../src/storage.js';

// Explicit live probe. The only HTTP transport is the configured loopback
// Ollama origin. No provider response is simulated and no prompts are logged.
const baseUrl = process.env.ECHA_PROBE_OLLAMA_URL ?? 'http://127.0.0.1:11411/v1';
const model = process.env.ECHA_PROBE_OLLAMA_MODEL ?? 'qwen2.5:3b';
ollamaGenerationEndpoint(baseUrl);
localInferenceResource(baseUrl);
const origin = new URL(baseUrl).origin;
const directory = await mkdtemp(join(tmpdir(), 'echa-live-cross-capability-'));
const database = join(directory, 'fixture.db');
const token = randomBytes(32).toString('hex');
const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
let store: Store | undefined, app: ReturnType<typeof createApi> | undefined;
let dispatches = 0, scopedContextObserved = false;
const transport: typeof fetch = async (input, init) => {
  const url = new URL(input instanceof Request ? input.url : String(input));
  if (url.origin !== origin || !['/api/chat', '/api/tags', '/api/show', '/v1/models'].includes(url.pathname)) {
    throw new Error('NONLOCAL_OR_UNEXPECTED_PROVIDER_REQUEST');
  }
  if (url.pathname === '/api/chat') {
    const body = JSON.parse(String(init?.body)) as { model?: string; stream?: boolean; messages?: Array<{ content?: string }> };
    if (body.model !== model || body.stream !== true) throw new Error('UNEXPECTED_INFERENCE_DISPATCH');
    const context = (body.messages ?? []).map(message => message.content ?? '').join('\n');
    if (context.includes('FOREIGN-CONTEXT-742')) throw new Error('FOREIGN_MEMORY_DISCLOSED');
    scopedContextObserved ||= context.includes('Prefer concise release notes.');
    dispatches++;
  }
  return fetch(input, { ...init, redirect: 'error' });
};
const registry = new ModelRegistry([{ id: 'ollama', kind: 'local', baseUrl,
  modelCapabilities: { [model]: { capabilities: ['chat'] } },
  ollamaOptions: { contextTokens: 4096, keepAliveSeconds: 60, maxOutputTokens: 160, cpuFallback: false }
}], transport, { requestTimeoutMs: 120_000, retryDelayMs: 0, maxRoutes: 1 });
const checks: string[] = [];
let stage = 'setup';
async function request(path: string, method = 'GET', body?: unknown, key?: string) {
  if (!app) throw new Error('APP_NOT_READY');
  return app.request(path, { method, headers: { ...headers, ...(key ? { 'idempotency-key': key } : {}) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }), signal: AbortSignal.timeout(150_000) });
}
async function json<T>(path: string, method: string, body: unknown, status: number, key?: string): Promise<T> {
  const response = await request(path, method, body, key);
  if (response.status !== status) throw new Error(`HTTP_STATUS_${response.status}`);
  return response.json() as Promise<T>;
}
async function stream(projectId: string, conversationId: string, prompt: string) {
  const response = await request('/v1/chat/stream', 'POST', { projectId, conversationId, privacy: 'local-only',
    providerId: 'ollama', model, messages: [{ role: 'user', content: prompt }] });
  if (response.status !== 200 || !response.body) throw new Error(`STREAM_HTTP_${response.status}`);
  const reader = response.body.getReader(), decoder = new TextDecoder();
  let pending = '', content = '', done = false, chunks = 0;
  try {
    while (true) {
      const part = await reader.read();
      if (part.done) break;
      chunks++;
      pending += decoder.decode(part.value, { stream: true });
      if (pending.length + content.length > 100_000) throw new Error('STREAM_LIMIT');
      let boundary: number;
      while ((boundary = pending.indexOf('\n\n')) >= 0) {
        const frame = pending.slice(0, boundary); pending = pending.slice(boundary + 2);
        const line = frame.split('\n').find(item => item.startsWith('data: '));
        if (!line) continue;
        const data = line.slice(6);
        if (data === '[DONE]') { done = true; continue; }
        const parsed = JSON.parse(data) as { choices?: Array<{ delta?: { content?: string } }> };
        content += parsed.choices?.[0]?.delta?.content ?? '';
      }
    }
  } finally { reader.releaseLock(); }
  if (!done || !content.trim() || !chunks) throw new Error('INCOMPLETE_STREAM');
  return content;
}
try {
  store = new Store(database); app = createApi(store, token, registry);
  const project = await json<{ id: string }>('/v1/projects', 'POST', { name: 'Synthetic release probe' }, 201);
  const other = await json<{ id: string }>('/v1/projects', 'POST', { name: 'Synthetic foreign project' }, 201);
  const root = `/v1/projects/${project.id}`;
  store.setProjectPrivacyPolicy(project.id, 0, 'local-only');
  await json(`${root}/memories`, 'POST', { content: 'Prefer concise release notes.' }, 201);
  await json(`/v1/projects/${other.id}/memories`, 'POST', { content: 'FOREIGN-CONTEXT-742 release notes.' }, 201);
  const conversation = await json<{ id: string }>(`${root}/conversations`, 'POST', { title: 'Release notes' }, 201);
  const messages = `${root}/conversations/${conversation.id}/messages`;
  const prompt = 'Write a concise release note for release ECHA-742 using staged verification. Include the release identifier.';
  const user = await json<{ id: string }>(messages, 'POST', { role: 'user', content: prompt }, 201, 'probe-user');
  checks.push('isolated-projects-and-memory');
  stage = 'streamed-local-chat';
  const content = await stream(project.id, conversation.id, prompt);
  assert.ok(dispatches > 0 && scopedContextObserved, 'Local dispatch must receive scoped memory.');
  const assistant = await json<{ id: string }>(messages, 'POST', { role: 'assistant', content }, 201, 'probe-assistant');
  checks.push('streamed-local-chat-and-scoped-context');
  stage = 'edit-branch';
  const branch = await json<{ conversation: { id: string; parentId: string }; message: { content: string } }>(
    `${messages}/${user.id}/edit`, 'POST', { content: 'Write concise release notes for ECHA-743 using staged verification.' }, 201, 'probe-edit');
  assert.equal(branch.conversation.parentId, conversation.id);
  assert.ok(branch.message.content.includes('ECHA-743'));
  const parentHistory = await json<{ messages: Array<{ id: string }> }>(messages, 'GET', undefined, 200);
  assert.deepEqual(parentHistory.messages.map(message => message.id), [user.id, assistant.id]);
  checks.push('edit-preserves-parent-and-creates-branch');
  stage = 'save-artifact';
  const { artifact } = await json<{ artifact: { id: string; content: string } }>(`${root}/artifacts/from-message`, 'POST',
    { conversationId: conversation.id, messageId: assistant.id }, 201, 'probe-artifact');
  assert.equal(artifact.content, content);
  assert.equal((await request(`/v1/projects/${other.id}/artifacts/${artifact.id}`)).status, 404);
  checks.push('saved-project-scoped-artifact');
  stage = 'restart';
  await app.dispose(); app = undefined; store.close(); store = new Store(database);
  app = createApi(store, token, registry);
  const restored = await json<{ artifact: { content: string } }>(`${root}/artifacts/${artifact.id}`, 'GET', undefined, 200);
  assert.equal(restored.artifact.content, content);
  const history = await json<{ messages: Array<{ id: string }> }>(messages, 'GET', undefined, 200);
  assert.ok(history.messages.some(message => message.id === assistant.id));
  assert.equal(store.getConversation(project.id, branch.conversation.id)?.parentId, conversation.id);
  assert.equal(store.getProjectPrivacyPolicy(project.id)?.privacy, 'local-only');
  const foreign = await json<{ memories: Array<{ content: string }> }>(`${root}/memories/retrieve?q=FOREIGN-CONTEXT-742`, 'GET', undefined, 200);
  assert.ok(foreign.memories.every(memory => !memory.content.includes('FOREIGN-CONTEXT-742')));
  checks.push('restart-restores-history-branch-artifact-and-privacy');
  console.log(JSON.stringify({ passed: true, provider: 'loopback-ollama-native', realInference: true, dispatches, checks }));
} catch {
  console.log(JSON.stringify({ passed: false, provider: 'loopback-ollama-native', stage, dispatches, checks }));
  process.exitCode = 1;
} finally {
  await app?.dispose(); store?.close(); registry.dispose();
  await rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
