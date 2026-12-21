import { isIP } from 'node:net';
import { resolve } from 'node:path';
import { Store } from './storage.js';
import { ModelRegistry, providersFromEnvironment } from './models.js';
import { Harness } from './harness.js';
import { PersonalAgentBackgroundDaemon } from './personal-agent-background-daemon.js';

const processEnvironmentKeys = [
  'PATH', 'Path', 'SystemRoot', 'SYSTEMROOT', 'WINDIR', 'TEMP', 'TMP', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'PROGRAMDATA'
];
const echaEnvironmentKeys = ['ECHA_DB_PATH', 'ECHA_OLLAMA_URL', 'ECHA_LOCAL_MODEL_CAPABILITIES',
  'ECHA_OLLAMA_NATIVE_OPTIONS', 'ECHA_OLLAMA_CONTEXT_TOKENS', 'ECHA_OLLAMA_KEEP_ALIVE_SECONDS',
  'ECHA_OLLAMA_MAX_OUTPUT_TOKENS', 'ECHA_OLLAMA_CPU_FALLBACK', 'ECHA_LOCAL_INFERENCE_COORDINATOR_DB'];
const allowedEnvironment = new Set([...processEnvironmentKeys, ...echaEnvironmentKeys]);
for (const key of Object.keys(process.env)) if (!allowedEnvironment.has(key)) delete process.env[key];

function isLoopbackOllamaUrl(value: string): boolean {
  try {
    const url = new URL(value);
    const host = url.hostname.replace(/^\[|\]$/gu, '').toLowerCase();
    const ipVersion = isIP(host);
    const loopback = host === 'localhost' || host.endsWith('.localhost') ||
      (ipVersion === 4 && host.startsWith('127.')) || (ipVersion === 6 && host === '::1');
    return url.protocol === 'http:' && loopback && !url.username && !url.password && !url.search && !url.hash;
  } catch { return false; }
}

const configuredOllamaUrl = process.env.ECHA_OLLAMA_URL;
if (configuredOllamaUrl && !isLoopbackOllamaUrl(configuredOllamaUrl)) {
  throw new Error('BACKGROUND_OLLAMA_URL_MUST_BE_LOOPBACK');
}

const store = new Store(resolve(process.env.ECHA_DB_PATH ?? '.data/echa.db'), undefined, { recoverTerminalSessions: false });
const controller = new AbortController();
const shutdown = () => controller.abort(new Error('BACKGROUND_DAEMON_SHUTDOWN'));
process.once('SIGINT', shutdown);
process.once('SIGTERM', shutdown);
const localEnvironment = {
  ECHA_OLLAMA_URL: configuredOllamaUrl,
  ECHA_LOCAL_MODEL_CAPABILITIES: process.env.ECHA_LOCAL_MODEL_CAPABILITIES,
  ECHA_OLLAMA_NATIVE_OPTIONS: process.env.ECHA_OLLAMA_NATIVE_OPTIONS,
  ECHA_OLLAMA_CONTEXT_TOKENS: process.env.ECHA_OLLAMA_CONTEXT_TOKENS,
  ECHA_OLLAMA_KEEP_ALIVE_SECONDS: process.env.ECHA_OLLAMA_KEEP_ALIVE_SECONDS,
  ECHA_OLLAMA_MAX_OUTPUT_TOKENS: process.env.ECHA_OLLAMA_MAX_OUTPUT_TOKENS,
  ECHA_OLLAMA_CPU_FALLBACK: process.env.ECHA_OLLAMA_CPU_FALLBACK
} as NodeJS.ProcessEnv;
const localProviders = providersFromEnvironment(localEnvironment).filter(provider => provider.kind === 'local');
const registry = new ModelRegistry(localProviders);
const harness = new Harness(store, registry);
const daemon = new PersonalAgentBackgroundDaemon(store, harness);

try {
  if (store.personalAgentDaemonEnabled()) {
    await registry.withInferencePriority('background', () => daemon.run(controller.signal));
  }
} catch (error) {
  const code = error instanceof Error && /^[A-Z0-9_]{1,80}$/.test(error.message)
    ? error.message : 'BACKGROUND_DAEMON_FAILED';
  console.error(code);
  process.exitCode = 1;
} finally {
  try { await daemon.stop(); }
  finally { registry.dispose(); store.close(); }
}
