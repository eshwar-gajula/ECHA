import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApi } from '../src/api.js';
import { ModelRegistry, type ProviderConfig } from '../src/models.js';
import { Store } from '../src/storage.js';

// Explicit opt-in. This probe performs four real local inference requests.
if (process.env.ECHA_LIVE_CAPABILITY_PROBE !== '1') throw new Error('LIVE_PROBE_OPT_IN_REQUIRED');
const config: ProviderConfig = { id: 'ollama-custom', kind: 'local', baseUrl: 'http://127.0.0.1:11411/v1' };
const modelId = 'qwen2.5:3b';
const directory = mkdtempSync(join(tmpdir(), 'echa-capability-restart-'));
const database = join(directory, 'probe.sqlite');
const credential = randomUUID();
let store = new Store(database), registry = new ModelRegistry([config]);
let api = createApi(store, credential, registry);
try {
  const response = await api.request('/v1/models/capability-check', { method: 'POST',
    headers: { authorization: `Bearer ${credential}`, 'content-type': 'application/json' },
    body: JSON.stringify({ privacy: 'local-only', providerId: config.id, modelId, consent: true }) });
  assert.equal(response.status, 200);
  const { report } = await response.json() as { report: { checks: Record<string, { outcome: string }> } };
  const outcomes = Object.fromEntries(Object.entries(report.checks).map(([name, check]) => [name, check.outcome]));
  console.log(JSON.stringify({ localModel: modelId, outcomes }));
  assert.deepEqual(Object.values(outcomes), ['passed', 'passed', 'passed', 'passed']);
  await api.dispose(); registry.dispose(); store.close();
  store = new Store(database); registry = new ModelRegistry([config]); api = createApi(store, credential, registry);
  const selection = await registry.select('local-only', undefined, undefined, 'tools');
  assert.equal(selection.model.id, modelId);
  assert.equal(selection.model.routingCapabilityEvidence?.source, 'explicit-native-probe');
  console.log('Verified persisted local capability evidence after reopening SQLite and recreating the registry.');
} catch {
  console.error('LIVE_CAPABILITY_RESTART_PROBE_FAILED');
  process.exitCode = 1;
} finally {
  await api.dispose(); registry.dispose(); store.close();
  rmSync(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
