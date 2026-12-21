import { parentPort, workerData } from 'node:worker_threads';
import { parseWorkspaceSymbols } from './workspace-symbol-parser.js';

try {
  const files = workerData.files as Array<{ path: string; source: string }>;
  if (!Array.isArray(files) || files.length > 128 || files.reduce((n, file) => n + Buffer.byteLength(file.source), 0) > 4 * 1024 * 1024) {
    throw new Error('INVALID_SYMBOL_SOURCE');
  }
  parentPort!.postMessage(files.map(file => ({ path: file.path, ...parseWorkspaceSymbols(file.path, file.source) })));
} catch { parentPort!.postMessage(null); }
