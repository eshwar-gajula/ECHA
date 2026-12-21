import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '../src/storage.js';
import { Harness } from '../src/harness.js';
import { ModelRegistry } from '../src/models.js';
import { ollamaGenerationEndpoint } from '../src/ollama-generation.js';
import { InferenceAdmission } from '../src/inference-admission.js';

// Explicit local-only end-to-end probe. The fixture contains no user data.
const url = process.env.ECHA_PROBE_OLLAMA_URL ?? 'http://127.0.0.1:11411/v1';
const model = process.env.ECHA_PROBE_OLLAMA_MODEL ?? 'qwen2.5:1.5b';
ollamaGenerationEndpoint(url);
const root = mkdtempSync(join(tmpdir(), 'echa-live-parallel-'));
const store = new Store(':memory:');
const registry = new ModelRegistry([{ id: 'local-probe', kind: 'local', baseUrl: url,
  modelCapabilities: { [model]: { capabilities: ['chat', 'tools'] } },
  ollamaOptions: { contextTokens: 4096, keepAliveSeconds: 60, maxOutputTokens: 512, cpuFallback: false }
}], fetch, { requestTimeoutMs: 120_000, retryDelayMs: 0, maxRoutes: 1,
  admission: new InferenceAdmission({ localConcurrency: 1, waitTimeoutMs: 180_000 }) });
try {
  writeFileSync(join(root, 'alpha.md'), 'Alpha status is green.');
  writeFileSync(join(root, 'beta.md'), 'Beta status is blue.');
  const project = store.createProject('Local inference probe');
  const task = store.createTask(project.id, 'Read the two fixture files and report their status values.');
  store.saveTaskPlan(project.id, task.id, 0, { steps: [
    { id: 'alpha', objective: 'Read alpha.md using workspace_readText and report its status.', acceptance: 'Report the status from alpha.md.', dependsOn: [], parallelReadOnly: true },
    { id: 'beta', objective: 'Read beta.md using workspace_readText and report its status.', acceptance: 'Report the status from beta.md.', dependsOn: [], parallelReadOnly: true }
  ] });
  const result = await new Harness(store, registry, root).runNext(project.id, { privacy: 'local-only', workspaceRoot: root,
    model, providerId: 'local-probe', signal: AbortSignal.timeout(240_000) }, () => {});
  const states = [...(store.getTaskPlanReadiness(project.id, task.id)?.readiness.values() ?? [])];
  const passed = result?.state === 'verifying' && states.every(state => state === 'completed') &&
    Boolean(result.evidence?.includes('alpha.md') && result.evidence.includes('beta.md'));
  const failureCode = result?.evidence?.match(/^Execution error: ([A-Z][A-Z0-9_]{1,80})$/u)?.[1];
  console.log(JSON.stringify({ probe: 'local-readonly-plan', passed, taskState: result?.state, stepStates: states, ...(failureCode ? { failureCode } : {}) }));
  if (!passed) process.exitCode = 1;
} catch { console.error('LOCAL_PLAN_PROBE_FAILED'); process.exitCode = 1; }
finally { registry.dispose(); store.close(); rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); }
