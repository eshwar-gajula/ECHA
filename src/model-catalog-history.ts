import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import type { ModelCapability, Probe, ProviderConfig } from './models.js';

export type CapabilitySource = 'operator-declared' | 'provider-reported' | 'unknown';
export type CatalogHealth = { checkedAt: string; lastSuccessfulAt: string | null;
  failure: 'authentication-required' | 'discovery-unavailable' | null; historyAvailable: boolean;
  lastSuccessfulModelCount: number | null; removedModelCount: number | null };

const MAX_PROVIDERS = 256;
const MAX_MODELS = 256;
const CAPABILITIES = new Set<ModelCapability>(['chat', 'tools', 'vision', 'audio', 'embedding', 'structured-output', 'reasoning-effort']);
const digest = (value: string) => createHash('sha256').update(value).digest('hex');

/** Historical diagnostics only. No stored data is used for model selection. */
export class ModelCatalogHistory {
  private readonly db: DatabaseSync;
  private closed = false;

  constructor(path: string) {
    try { this.db = new DatabaseSync(path); } catch { throw new Error('MODEL_CATALOG_HISTORY_UNAVAILABLE'); }
    try {
      this.db.exec(`PRAGMA busy_timeout=250; CREATE TABLE IF NOT EXISTS catalog_history (
        provider_key TEXT PRIMARY KEY, checked_ms INTEGER NOT NULL, success_ms INTEGER,
        status TEXT NOT NULL, catalog TEXT NOT NULL)`);
    } catch { this.db.close(); throw new Error('MODEL_CATALOG_HISTORY_UNAVAILABLE'); }
  }

  record(config: ProviderConfig, probe: Probe, checkedMs: number): CatalogHealth {
    const failure = probe.status === 'available' ? null : probe.status === 'auth-required'
      ? 'authentication-required' as const : 'discovery-unavailable' as const;
    const base = { checkedAt: new Date(checkedMs).toISOString(), lastSuccessfulAt: probe.status === 'available'
      ? new Date(checkedMs).toISOString() : null, failure, historyAvailable: false,
      lastSuccessfulModelCount: probe.status === 'available' ? probe.models.length : null, removedModelCount: null };
    if (this.closed) return base;
    const key = digest(JSON.stringify([config.id, config.kind, config.baseUrl, config.protocol ?? 'chat-completions']));
    // Persist only hashes of identifiers and allowlisted capability metadata.
    const catalog = JSON.stringify(probe.models.slice(0, MAX_MODELS).map(model => ({
      key: digest(model.id), source: model.capabilitySource ?? 'unknown',
      capabilities: (model.capabilities ?? []).filter(capability => CAPABILITIES.has(capability))
    })));
    let transaction = false;
    try {
      this.db.exec('BEGIN IMMEDIATE'); transaction = true;
      const existing = this.db.prepare('SELECT checked_ms, success_ms, status, catalog FROM catalog_history WHERE provider_key=?')
        .get(key) as { checked_ms: number; success_ms: number | null; status: string; catalog: string } | undefined;
      if (existing && existing.checked_ms > checkedMs) {
        this.db.exec('COMMIT'); transaction = false;
        return base;
      }
      const successMs = probe.status === 'available' ? checkedMs : existing?.success_ms ?? null;
      let previousKeys: string[] = [];
      if (existing) {
        try { previousKeys = (JSON.parse(existing.catalog) as Array<{ key: string }>).map(item => item.key); }
        catch { /* A damaged history row cannot affect live discovery. */ }
      }
      const currentKeys = new Set(probe.models.slice(0, MAX_MODELS).map(model => digest(model.id)));
      // A capped snapshot cannot establish which omitted entries disappeared.
      const removedModelCount = probe.status === 'available' && existing?.success_ms != null &&
        previousKeys.length < MAX_MODELS && probe.models.length <= MAX_MODELS
        ? previousKeys.filter(key => !currentKeys.has(key)).length : null;
      // On failure retain the last successful snapshot as historical evidence.
      this.db.prepare(`INSERT INTO catalog_history(provider_key,checked_ms,success_ms,status,catalog) VALUES(?,?,?,?,?)
        ON CONFLICT(provider_key) DO UPDATE SET checked_ms=excluded.checked_ms,success_ms=excluded.success_ms,
        status=excluded.status,catalog=excluded.catalog`).run(key, checkedMs, successMs, probe.status,
          probe.status === 'available' ? catalog : existing?.catalog ?? '[]');
      this.db.exec(`DELETE FROM catalog_history WHERE provider_key IN (
        SELECT provider_key FROM catalog_history ORDER BY checked_ms DESC, provider_key LIMIT -1 OFFSET ${MAX_PROVIDERS})`);
      this.db.exec('COMMIT'); transaction = false;
      return { ...base, lastSuccessfulAt: successMs === null ? null : new Date(successMs).toISOString(), historyAvailable: true,
        lastSuccessfulModelCount: probe.status === 'available' ? probe.models.length :
          existing?.success_ms != null && previousKeys.length < MAX_MODELS ? previousKeys.length : null,
        removedModelCount };
    } catch {
      if (transaction) { try { this.db.exec('ROLLBACK'); } catch { /* Database unavailable. */ } }
      return base;
    }
  }

  close(): void { if (!this.closed) { this.closed = true; this.db.close(); } }
}
