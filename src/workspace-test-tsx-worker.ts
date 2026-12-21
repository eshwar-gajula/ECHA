import { parentPort, workerData } from 'node:worker_threads';
import { createHash } from 'node:crypto';
import ts from 'typescript-compiler';
import { prepareWorkspaceTestTsx } from './workspace-test-tsx.js';

// No workspace files are opened and no generated code is executed here.
try {
  const input = workerData.files as Record<string, string>;
  const files = prepareWorkspaceTestTsx(input);
  const entries = Object.entries(files).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0);
  if (entries.reduce((bytes, [, text]) => bytes + Buffer.byteLength(text), 0) > 8 * 1024 * 1024) {
    throw new Error('TEST_TSX_OUTPUT_LIMIT');
  }
  const compilerVersion = ts.version;
  const original = Object.entries(input).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0);
  const fingerprint = createHash('sha256').update(JSON.stringify(['echa-test-tsx-v1', compilerVersion, original, entries])).digest('hex');
  parentPort!.postMessage({ ok: true, files, compilerVersion, fingerprint });
} catch (error) {
  const code = error instanceof Error && ['INVALID_TEST_SNAPSHOT', 'TEST_TSX_OUTPUT_COLLISION', 'TEST_TSX_IMPORT_UNSUPPORTED',
    'TEST_TSX_FACTORY_REQUIRED', 'TEST_TSX_COMPILE_FAILED', 'TEST_TSX_OUTPUT_LIMIT'].includes(error.message)
    ? error.message : 'TEST_TSX_PREPARATION_FAILED';
  parentPort!.postMessage({ ok: false, code });
}
