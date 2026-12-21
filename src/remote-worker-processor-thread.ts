import { parentPort, workerData } from 'node:worker_threads';
import { createRemoteOllamaProcessor, type RemoteOllamaConfig } from './remote-worker-ollama.js';

if (!parentPort) throw new Error('WORKER_PROCESSOR_FAILED');
const { config, input } = workerData as { config: RemoteOllamaConfig; input: string };
try {
  const summary = await createRemoteOllamaProcessor(config)(input, new AbortController().signal);
  parentPort.postMessage({ summary });
} catch {
  // The parent receives a generic failure and never receives provider details.
  parentPort.postMessage({ failed: true });
} finally { parentPort.close(); }
