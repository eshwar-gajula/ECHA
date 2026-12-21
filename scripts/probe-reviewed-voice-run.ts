import { createApi } from '../src/api.js';
import { Harness } from '../src/harness.js';
import { ModelRegistry } from '../src/models.js';
import { Store } from '../src/storage.js';

// Intentionally fixed to a loopback Ollama instance and one harmless task.
const model = 'qwen2.5:1.5b';
const token = 'isolated-voice-probe-token-not-a-credential';
const store = new Store(':memory:');
const signal = AbortSignal.timeout(45_000);
const registry = new ModelRegistry([{ id: 'ollama-local', kind: 'local', baseUrl: 'http://127.0.0.1:11411/v1' }],
  fetch, { probeTimeoutMs: 3000, requestTimeoutMs: 40_000, retryDelayMs: 0, maxRoutes: 1 });
const harness = new Harness(store, registry);
const api = createApi(store, token, registry, undefined, harness);
const started = Date.now();
try {
  const project = store.createProject('Isolated voice verification');
  const task = store.createTask(project.id, 'Calculate 2 + 2 and record the answer as completion evidence.');
  const response = await api.request(`/v1/projects/${project.id}/tasks/run-next`, {
    method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ reviewedVoiceRun: true, privacy: 'local-only', engine: 'native',
      taskId: task.id, model, providerId: 'ollama-local' }), signal
  });
  const current = store.getTask(project.id, task.id);
  const effects = store.db.prepare('SELECT tool_id,state FROM tool_effects WHERE task_id=?').all(task.id) as Array<{ tool_id: string; state: string }>;
  console.log(JSON.stringify({ probe: 'reviewed-voice-run', provider: 'local-ollama', model,
    httpStatus: response.status, taskState: current?.state ?? null,
    expectedAnswerReported: /\b4\b/u.test(current?.evidence ?? ''),
    independentReviewPending: current?.state === 'verifying', completionToolSucceeded: effects.some(e => e.tool_id === 'task.recordCompletion' && e.state === 'succeeded'),
    effectTypes: effects.map(e => ({ tool: e.tool_id, state: e.state })), elapsedMs: Date.now() - started }));
  if (!response.ok || current?.state !== 'verifying' || !/\b4\b/u.test(current?.evidence ?? '') ||
      !effects.some(e => e.tool_id === 'task.recordCompletion' && e.state === 'succeeded')) process.exitCode = 1;
} catch {
  console.log(JSON.stringify({ probe: 'reviewed-voice-run', result: signal.aborted ? 'timeout' : 'failed', elapsedMs: Date.now() - started }));
  process.exitCode = 1;
} finally { store.close(); }
