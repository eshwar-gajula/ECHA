import { randomUUID } from 'node:crypto';

export class CliError extends Error {}
export type CliConfig = { baseUrl: string; token: string };

/** Restrict bearer credentials to the local ECHA server and never follow redirects. */
export function cliConfig(env: NodeJS.ProcessEnv): CliConfig {
  let url: URL;
  try { url = new URL(env.ECHA_API_URL ?? `http://127.0.0.1:${env.ECHA_PORT ?? '8766'}`); }
  catch { throw new CliError('Invalid ECHA_API_URL. Use a loopback HTTP address.'); }
  if (url.protocol !== 'http:' || !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) ||
      url.username || url.password || url.search || url.hash || url.pathname !== '/') {
    throw new CliError('ECHA_API_URL must be a loopback HTTP origin.');
  }
  if (url.hostname === 'localhost') url.hostname = '127.0.0.1';
  const token = env.ECHA_API_TOKEN;
  if (!token || token.length < 32 || /[\s\u0000-\u001f\u007f]/u.test(token)) {
    throw new CliError('Set ECHA_API_TOKEN to the server token (at least 32 characters).');
  }
  return { baseUrl: url.origin, token };
}

const safeCodes = new Set(['UNAUTHORIZED', 'PROJECT_NOT_FOUND', 'CONVERSATION_NOT_FOUND', 'CONVERSATION_READONLY',
  'NO_AVAILABLE_MODEL', 'MODEL_UNAVAILABLE_OR_FORBIDDEN', 'PROJECT_PRIVACY_RESTRICTED', 'PROVIDER_FAILED',
  'INVALID_OBJECTIVE', 'IDEMPOTENCY_CONFLICT', 'INVALID_MESSAGES', 'MODELS_NOT_CONFIGURED', 'PARENT_NOT_FOUND',
  'TEMPORARY_BRANCH_FORBIDDEN', 'CONVERSATION_ARCHIVED', 'CONVERSATION_EXPIRED', 'TASK_NOT_FOUND',
  'REVISION_CONFLICT', 'INVALID_TRANSITION', 'TASK_SUPERVISOR_MANAGED', 'HARNESS_NOT_CONFIGURED']);

export function projectPath(id: string): string {
  if (!id.trim() || id.length > 128 || /[\u0000-\u001f\u007f/\\]/u.test(id) || id === '.' || id === '..') {
    throw new CliError('Invalid project identifier.');
  }
  return `/v1/projects/${encodeURIComponent(id)}`;
}

function conversationPath(projectId: string, id: string): string {
  if (!id.trim() || id.length > 128 || /[\u0000-\u001f\u007f/\\]/u.test(id) || id === '.' || id === '..') {
    throw new CliError('Invalid conversation identifier.');
  }
  return `${projectPath(projectId)}/conversations/${encodeURIComponent(id)}`;
}

function taskPath(projectId: string, id: string): string {
  if (!id.trim() || id.length > 128 || /[\u0000-\u001f\u007f/\\]/u.test(id) || id === '.' || id === '..') {
    throw new CliError('Invalid task identifier.');
  }
  return `${projectPath(projectId)}/tasks/${encodeURIComponent(id)}`;
}

type CliTask = { id: string; projectId: string; state: string; revision: number };

type CliMessage = { role: 'user' | 'assistant' | 'system'; content: string };
type CliConversation = { id: string; projectId: string; mode: string; isTemporary: boolean };

export class EchaCliClient {
  constructor(private readonly config: CliConfig, private readonly fetcher: typeof fetch = fetch) {}

  private async request(path: string, body?: unknown, signal?: AbortSignal, stream = false): Promise<Response> {
    const timeout = AbortSignal.timeout(stream ? 300_000 : 30_000);
    const combined = signal ? AbortSignal.any([signal, timeout]) : timeout;
    let response: Response;
    try {
      response = await this.fetcher(this.config.baseUrl + path, {
        method: body === undefined ? 'GET' : 'POST', redirect: 'error', signal: combined,
        headers: { Authorization: `Bearer ${this.config.token}`, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
          ...(stream ? { Accept: 'text/event-stream' } : {}), ...(body === undefined || stream ? {} : { 'Idempotency-Key': randomUUID() }) },
        ...(body === undefined ? {} : { body: JSON.stringify(body) })
      });
    } catch {
      throw new CliError(combined.aborted ? 'Request cancelled or timed out.' : 'Could not reach the local ECHA server.');
    }
    if (!response.ok) {
      const data: unknown = await response.json().catch(() => null);
      const code = data && typeof data === 'object' && 'error' in data && typeof data.error === 'string' && safeCodes.has(data.error)
        ? ` (${data.error})` : '';
      throw new CliError(`ECHA returned HTTP ${response.status}${code}.`);
    }
    return response;
  }

  private async json(path: string, body?: unknown, signal?: AbortSignal): Promise<unknown> {
    const response = await this.request(path, body, signal);
    try { return await response.json(); } catch { throw new CliError('ECHA returned invalid JSON.'); }
  }
  health(signal?: AbortSignal) { return this.json('/health', undefined, signal); }
  projects(signal?: AbortSignal) { return this.json('/v1/projects', undefined, signal); }
  tasks(projectId: string, signal?: AbortSignal) { return this.json(`${projectPath(projectId)}/tasks`, undefined, signal); }
  task(projectId: string, taskId: string, signal?: AbortSignal) { return this.json(taskPath(projectId, taskId), undefined, signal); }
  async taskAction(projectId: string, taskId: string, action: 'pause' | 'resume' | 'cancel', signal?: AbortSignal) {
    const path = taskPath(projectId, taskId);
    const current = await this.task(projectId, taskId, signal) as Partial<CliTask>;
    if (!current || current.id !== taskId || current.projectId !== projectId || !Number.isSafeInteger(current.revision)) {
      throw new CliError('Invalid task response.');
    }
    if (action === 'cancel') {
      if (!['queued', 'paused', 'running', 'waiting', 'verifying', 'recovering'].includes(current.state ?? '')) {
        throw new CliError('This task is already stopped.');
      }
      return this.json(`${path}/cancel-run`, {}, signal);
    }
    if (current.state !== (action === 'pause' ? 'queued' : 'paused')) {
      throw new CliError(action === 'pause' ? 'Only queued tasks can be paused.' : 'Only paused tasks can be resumed.');
    }
    return this.json(`${path}/transition`, { state: action === 'pause' ? 'paused' : 'queued', revision: current.revision }, signal);
  }
  conversations(projectId: string, signal?: AbortSignal) { return this.json(`${projectPath(projectId)}/conversations`, undefined, signal); }
  messages(projectId: string, conversationId: string, signal?: AbortSignal) {
    return this.json(`${conversationPath(projectId, conversationId)}/messages`, undefined, signal);
  }
  async branch(projectId: string, parentId: string, title: string, signal?: AbortSignal) {
    conversationPath(projectId, parentId);
    if (!title.trim() || title.trim().length > 200) throw new CliError('Branch title must contain 1–200 characters.');
    return this.json(`${projectPath(projectId)}/conversations`, { title: title.trim(), parentId }, signal);
  }
  createTask(projectId: string, objective: string, signal?: AbortSignal) {
    if (!objective.trim() || objective.length > 10000) throw new CliError('Task objective must contain 1–10000 characters.');
    return this.json(`${projectPath(projectId)}/tasks`, { objective: objective.trim() }, signal);
  }

  async chat(projectId: string, prompt: string, onDelta: (text: string) => void, signal?: AbortSignal, resumeId?: string): Promise<void> {
    const path = projectPath(projectId);
    if (!prompt.trim() || prompt.length > 100000) throw new CliError('Chat prompt must contain 1–100000 characters.');
    let conversation: Partial<CliConversation>;
    let history: CliMessage[] = [];
    if (resumeId !== undefined) {
      conversationPath(projectId, resumeId);
      const list = await this.conversations(projectId, signal) as { conversations?: CliConversation[] };
      const found = Array.isArray(list?.conversations) ? list.conversations.find(item => item && item.id === resumeId && item.projectId === projectId) : undefined;
      if (!found || found.mode !== 'chat' || found.isTemporary) throw new CliError('Active chat conversation not found in this project.');
      conversation = found;
      const page = await this.json(`${conversationPath(projectId, resumeId)}/messages?limit=49`, undefined, signal) as { messages?: CliMessage[] };
      if (!Array.isArray(page?.messages) || page.messages.some(message => !message ||
          !['user', 'assistant', 'system'].includes(message.role) || typeof message.content !== 'string' || message.content.length > 100000)) {
        throw new CliError('Invalid conversation history response.');
      }
      history = page.messages.map(({ role, content }) => ({ role, content }));
      // Leave room for the current prompt and request envelope under the API body limit.
      while (history.length && Buffer.byteLength(JSON.stringify(history), 'utf8') + Buffer.byteLength(JSON.stringify(prompt), 'utf8') > 900_000) history.shift();
    } else {
      conversation = await this.json(`${path}/conversations`, { title: 'CLI conversation', mode: 'chat' }, signal) as Partial<CliConversation>;
    }
    if (typeof conversation?.id !== 'string') throw new CliError('Invalid conversation response.');
    const conversationId = conversation.id;
    const messagesPath = `${conversationPath(projectId, conversationId)}/messages`;
    const message = await this.json(messagesPath, { role: 'user', content: prompt }, signal) as { id?: unknown };
    if (typeof message?.id !== 'string' || !message.id) throw new CliError('Invalid message response.');
    const response = await this.request('/v1/chat/stream', { projectId, conversationId, userMessageId: message.id,
      privacy: 'local-only', messages: [...history, { role: 'user', content: prompt }] }, signal, true);
    if (!response.body || !response.headers.get('content-type')?.includes('text/event-stream')) throw new CliError('ECHA returned no chat stream.');
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '', answer = '', done = false, eventName = '', data: string[] = [], receipt: string | undefined;
    try {
      while (!done) {
        const chunk = await reader.read();
        buffer += decoder.decode(chunk.value, { stream: !chunk.done });
        if (buffer.length > 1_048_576) throw new CliError('Chat stream exceeded the event limit.');
        const lines = buffer.split(/\r?\n/u);
        buffer = lines.pop() ?? '';
        for (const line of lines) {
          if (line.startsWith('event:')) eventName = line.slice(6).trim();
          else if (line.startsWith('data:')) { data.push(line.slice(5).trimStart()); if (data.join('\n').length > 1_048_576) throw new CliError('Chat stream exceeded the event limit.'); }
          else if (!line) {
            const payload = data.join('\n'); data = [];
            if (!payload) { eventName = ''; continue; }
            if (payload === '[DONE]') { done = true; break; }
            let parsed: { error?: unknown; choices?: Array<{ delta?: { content?: unknown } }>; citationReceipt?: unknown };
            try { parsed = JSON.parse(payload) as typeof parsed; } catch { throw new CliError('Invalid chat stream event.'); }
            if (!parsed || typeof parsed !== 'object' || parsed.error) throw new CliError('The provider reported a streaming error.');
            if (eventName === 'echa.citations') {
              if (typeof parsed.citationReceipt === 'string' && parsed.citationReceipt.length <= 2048) receipt = parsed.citationReceipt;
            } else {
              const delta = parsed.choices?.[0]?.delta?.content;
              if (typeof delta === 'string') {
                answer += delta;
                if (answer.length > 100000) throw new CliError('Chat response exceeded the size limit.');
                onDelta(delta);
              }
            }
            eventName = '';
          }
        }
        if (chunk.done) break;
      }
    } catch (error) {
      if (error instanceof CliError) throw error;
      throw new CliError('Chat stream interrupted. The user message was saved.');
    } finally { await reader.cancel().catch(() => {}); reader.releaseLock(); }
    if (!done || !answer.trim()) throw new CliError('Chat stream did not complete. The user message was saved.');
    await this.json(messagesPath, { role: 'assistant', content: answer, ...(receipt ? { citationReceipt: receipt } : {}) }, signal);
  }
}
