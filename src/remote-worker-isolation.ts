import { Worker } from 'node:worker_threads';
import { tmpdir } from 'node:os';
import { validateRemoteOllamaConfig, type RemoteOllamaConfig } from './remote-worker-ollama.js';

/** Run each configured Ollama job in a disposable thread. The worker receives
 * only the model configuration and job text, with no inherited credentials. */
export function createIsolatedRemoteOllamaProcessor(raw: RemoteOllamaConfig) {
  const config = validateRemoteOllamaConfig(raw);
  return async (input: string, signal: AbortSignal): Promise<string> => {
    signal.throwIfAborted();
    if (typeof input !== 'string' || !input.trim() || input.length > 20_000) throw new Error('INVALID_WORKER_OLLAMA_INPUT');
    const source = import.meta.url.endsWith('.ts');
    const worker = new Worker(new URL(source ? './remote-worker-processor-thread.ts' : './remote-worker-processor-thread.js', import.meta.url), {
      // The development loader needs a valid temp directory on Windows. Do not
      // inherit provider credentials or other process environment variables.
      workerData: { config, input }, env: source ? { TEMP: tmpdir(), TMP: tmpdir(), TMPDIR: tmpdir(), TSX_DISABLE_CACHE: '1' } : {},
      execArgv: source ? ['--import', 'tsx'] : [],
      resourceLimits: { maxOldGenerationSizeMb: 128, stackSizeMb: 4 }
    });
    try {
      return await new Promise<string>((resolve, reject) => {
        const abort = () => reject(signal.reason ?? new Error('WORKER_CANCELLED'));
        signal.addEventListener('abort', abort, { once: true });
        worker.once('message', (message: unknown) => {
          signal.removeEventListener('abort', abort);
          if (signal.aborted) { reject(signal.reason); return; }
          if (!message || typeof message !== 'object' || !('summary' in message) || typeof message.summary !== 'string' ||
              !message.summary.trim() || message.summary.length > 4000) { reject(new Error('WORKER_PROCESSOR_FAILED')); return; }
          resolve(message.summary);
        });
        worker.once('error', () => { signal.removeEventListener('abort', abort); reject(new Error('WORKER_PROCESSOR_FAILED')); });
        worker.once('exit', () => { signal.removeEventListener('abort', abort); reject(new Error('WORKER_PROCESSOR_FAILED')); });
        if (signal.aborted) abort();
      });
    } finally {
      // Termination also disposes outstanding network requests and thread handles.
      // Fail closed if a native operation prevents a timely termination.
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        await Promise.race([worker.terminate(), new Promise<never>((_resolve, reject) => {
          timer = setTimeout(() => { worker.unref(); reject(new Error('WORKER_PROCESSOR_UNRESPONSIVE')); }, 1000);
        })]);
      } finally { clearTimeout(timer); }
    }
  };
}
