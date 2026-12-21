import { runRemoteWorker } from './remote-worker-client.js';
import { remoteWorkerProcessorFromEnvironment } from './remote-worker-ollama.js';
import { createIsolatedRemoteOllamaProcessor } from './remote-worker-isolation.js';
import { isRemoteCapability } from './remote-numeric-stats.js';

const controller = new AbortController();
process.once('SIGINT', () => controller.abort());
process.once('SIGTERM', () => controller.abort());
try {
  const endpoint = process.env.ECHA_WORKER_ENDPOINT, token = process.env.ECHA_WORKER_TOKEN;
  const capability = process.env.ECHA_WORKER_CAPABILITY ?? 'text-summary';
  if (!isRemoteCapability(capability) || (capability === 'numeric-stats' && process.env.ECHA_WORKER_PROCESSOR === 'ollama')) throw new Error('INVALID_WORKER_CONFIGURATION');
  if (!endpoint || !token) throw new Error('WORKER_CONFIGURATION_REQUIRED');
  // Validate the existing configuration before starting the polling loop.
  const configured = remoteWorkerProcessorFromEnvironment(process.env);
  const processor = configured ? createIsolatedRemoteOllamaProcessor({
    origin: process.env.ECHA_WORKER_OLLAMA_ORIGIN!, model: process.env.ECHA_WORKER_OLLAMA_MODEL!
  }) : undefined;
  await runRemoteWorker(endpoint, token, controller.signal, fetch, false, {
    capability,
    ...(processor ? { process: processor } : {}),
    onJobFailure: code => console.warn(code)
  });
} catch (error) {
  if (!controller.signal.aborted) {
    const code = error instanceof Error && /^[A-Z0-9_]{1,80}$/u.test(error.message) ? error.message : 'WORKER_UNAVAILABLE';
    console.error(code);
    process.exitCode = 1;
  }
}
