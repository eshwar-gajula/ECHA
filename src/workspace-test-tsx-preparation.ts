import { Worker } from 'node:worker_threads';

export type PreparedWorkspaceTestTsx = {
  files: Record<string, string>; compilerVersion: string; fingerprint: string;
};

let activePreparations = 0;

/** Transform captured inputs in a disposable worker. The timeout bounds CPU
 * work even for pathological source, and cancellation never returns a result. */
export async function prepareWorkspaceTestTsxBounded(files: Readonly<Record<string, string>>, signal: AbortSignal,
  timeoutMs = 15_000): Promise<PreparedWorkspaceTestTsx> {
  signal.throwIfAborted();
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 15_000) throw new Error('INVALID_TEST_TSX_TIMEOUT');
  // Bound the structured clone before starting a worker. Full path and text
  // validation is repeated by the transformer in the worker.
  const entries = Object.entries(files);
  if (entries.length > 128 || entries.some(([path, text]) => path.length > 1000 || typeof text !== 'string' || Buffer.byteLength(text) > 65_536) ||
      entries.reduce((total, [, text]) => total + Buffer.byteLength(text), 0) > 4 * 1024 * 1024) throw new Error('INVALID_TEST_SNAPSHOT');
  if (activePreparations >= 2) throw new Error('TEST_TSX_PREPARATION_BUSY');
  activePreparations++;
  try {
  const worker = new Worker(new URL(import.meta.url.endsWith('.ts') ? './workspace-test-tsx-worker.ts' : './workspace-test-tsx-worker.js', import.meta.url), {
    workerData: { files }, execArgv: import.meta.url.endsWith('.ts') ? ['--import', 'tsx'] : [], resourceLimits: { maxOldGenerationSizeMb: 128 }
  });
  try {
    return await new Promise<PreparedWorkspaceTestTsx>((resolve, reject) => {
      let settled = false;
      const finish = (action: () => void) => {
        if (settled) return;
        settled = true; clearTimeout(timer); signal.removeEventListener('abort', abort); action();
      };
      const abort = () => finish(() => reject(signal.reason ?? new Error('REQUEST_CANCELLED')));
      const timer = setTimeout(() => finish(() => reject(new Error('TEST_TSX_PREPARATION_TIMEOUT'))), timeoutMs);
      signal.addEventListener('abort', abort, { once: true });
      worker.once('message', (message: { ok?: boolean; code?: string; files?: Record<string, string>; compilerVersion?: string; fingerprint?: string }) => {
        if (!message.ok) { finish(() => reject(new Error(message.code ?? 'TEST_TSX_PREPARATION_FAILED'))); return; }
        if (!message.files || typeof message.compilerVersion !== 'string' || !/^[0-9a-f]{64}$/u.test(message.fingerprint ?? '')) {
          finish(() => reject(new Error('TEST_TSX_PREPARATION_FAILED'))); return;
        }
        finish(() => resolve({ files: message.files!, compilerVersion: message.compilerVersion!, fingerprint: message.fingerprint! }));
      });
      worker.once('error', () => finish(() => reject(new Error('TEST_TSX_PREPARATION_FAILED'))));
      worker.once('exit', () => finish(() => reject(new Error('TEST_TSX_PREPARATION_FAILED'))));
      if (signal.aborted) abort();
    });
  } finally { await worker.terminate(); }
  } finally { activePreparations--; }
}
