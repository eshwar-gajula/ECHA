import { createHash } from 'node:crypto';
import { Worker } from 'node:worker_threads';
import { captureWorkspaceSnapshot } from './workspace-snapshot.js';
import { containsLikelySecretContent } from './workspace-policy.js';
import type { NativeWorkspaceAddon, NativeWorkspaceRoot } from './native-workspace.js';
import type { WorkspaceDirectoryIdentity } from './workspace-boundary.js';
import type { WorkspaceSymbol } from './workspace-symbol-parser.js';

type Parsed = { symbols: WorkspaceSymbol[]; truncated: boolean };
type Entry = { path: string; source: string; key: string };
// The cache contains declaration metadata only. Bound it independently of project
// count; keys include the source hash and path so changed files cannot reuse it.
const cache = new Map<string, Parsed>();
let active = 0;

export function validWorkspaceSymbolSearch(value: unknown): value is { query: string; limit?: number } {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const input = value as Record<string, unknown>;
  return Object.keys(input).every(key => key === 'query' || key === 'limit') && typeof input.query === 'string' &&
    input.query.trim().length > 0 && input.query.length <= 128 && !/[\x00-\x1f\x7f-\x9f]/u.test(input.query) &&
    !containsLikelySecretContent(input.query) && (input.limit === undefined ||
      (Number.isSafeInteger(input.limit) && Number(input.limit) >= 1 && Number(input.limit) <= 100));
}

async function parseMissing(files: Entry[], signal: AbortSignal): Promise<Array<Parsed & { path: string }>> {
  signal.throwIfAborted();
  const worker = new Worker(new URL(import.meta.url.endsWith('.ts') ? './workspace-symbol-worker.ts' : './workspace-symbol-worker.js', import.meta.url), {
    workerData: { files: files.map(({ path, source }) => ({ path, source })) },
    execArgv: import.meta.url.endsWith('.ts') ? ['--import', 'tsx'] : [], resourceLimits: { maxOldGenerationSizeMb: 128 }
  });
  try {
    return await new Promise((resolve, reject) => {
      let settled = false;
      const finish = (action: () => void) => {
        if (settled) return;
        settled = true; clearTimeout(timer); signal.removeEventListener('abort', abort); action();
      };
      const abort = () => finish(() => reject(signal.reason ?? new Error('REQUEST_CANCELLED')));
      const timer = setTimeout(() => finish(() => reject(new Error('WORKSPACE_SYMBOL_TIMEOUT'))), 15_000);
      signal.addEventListener('abort', abort, { once: true });
      worker.once('message', (result: Array<Parsed & { path: string }> | null) => finish(() => {
        if (!result || result.length !== files.length || result.some((item, i) => item.path !== files[i]?.path ||
            !Array.isArray(item.symbols) || item.symbols.length > 256 || typeof item.truncated !== 'boolean')) {
          reject(new Error('WORKSPACE_SYMBOL_FAILED')); return;
        }
        resolve(result);
      }));
      worker.once('error', () => finish(() => reject(new Error('WORKSPACE_SYMBOL_FAILED'))));
      worker.once('exit', () => finish(() => reject(new Error('WORKSPACE_SYMBOL_FAILED'))));
      if (signal.aborted) abort();
    });
  } finally { await worker.terminate(); }
}

/** Search a fresh, native-captured source snapshot. Results contain names and
 * locations only, with explicit coverage limits and a snapshot fingerprint. */
export async function searchWorkspaceSymbols(identity: WorkspaceDirectoryIdentity, capability: NativeWorkspaceRoot,
  addon: NativeWorkspaceAddon, input: { query: string; limit?: number }, signal: AbortSignal) {
  if (!validWorkspaceSymbolSearch(input)) throw new Error('INVALID_SYMBOL_SEARCH');
  if (active >= 2) throw new Error('WORKSPACE_SYMBOL_BUSY');
  active++;
  try {
    const bounded = AbortSignal.any([signal, AbortSignal.timeout(30_000)]);
    const snapshot = await captureWorkspaceSnapshot(identity, capability, addon, bounded, 'symbols');
    const entries: Entry[] = Object.entries(snapshot.files).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)
      .map(([path, source]) => ({ path, source, key: createHash('sha256').update(JSON.stringify([path, source])).digest('hex') }));
    const missing = entries.filter(entry => !cache.has(entry.key));
    // Keep a per-request map so concurrent cache eviction cannot affect results.
    const parsed = new Map<string, Parsed>();
    for (const entry of entries) { const hit = cache.get(entry.key); if (hit) parsed.set(entry.key, hit); }
    if (missing.length) {
      const results = await parseMissing(missing, bounded);
      for (const [index, result] of results.entries()) {
        const key = missing[index]!.key;
        const item = { symbols: result.symbols, truncated: result.truncated };
        parsed.set(key, item); cache.set(key, item);
        while (cache.size > 1024) cache.delete(cache.keys().next().value!);
      }
    }
    const current = await captureWorkspaceSnapshot(identity, capability, addon, bounded, 'symbols');
    bounded.throwIfAborted();
    if (current.fingerprint !== snapshot.fingerprint) throw new Error('WORKSPACE_SYMBOL_CHANGED');
    const query = input.query.trim().toLocaleLowerCase();
    const limit = input.limit ?? 30;
    const matches: Array<WorkspaceSymbol & { path: string }> = [];
    let truncated = snapshot.truncated;
    for (const entry of entries) {
      const item = parsed.get(entry.key)!;
      truncated ||= item.truncated;
      for (const symbol of item.symbols) {
        if (!symbol.name.toLocaleLowerCase().includes(query) || containsLikelySecretContent(symbol.name)) continue;
        if (matches.length >= limit) { truncated = true; continue; }
        matches.push({ path: entry.path, ...symbol });
      }
    }
    return { matches, filesIndexed: entries.length, sourceFingerprint: snapshot.fingerprint, truncated };
  } finally { active--; }
}
