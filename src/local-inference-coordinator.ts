import { createHash, randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { performance } from 'node:perf_hooks';

export type LocalInferenceCoordinatorOptions = {
  databasePath: string;
  concurrency?: number;
  leaseMs?: number;
  waitTimeoutMs?: number;
  pollMs?: number;
};

/** The caller must stop actual inference when signal aborts and release in finally. */
export type CoordinatedInferenceLease = {
  readonly signal: AbortSignal;
  assertOwned(): void;
  release(): void;
};

const NOW = "CAST(unixepoch('subsec') * 1000 AS INTEGER)";
const safeInteger = (value: number | undefined, fallback: number, min: number, max: number) => {
  if (value === undefined) return fallback;
  if (!Number.isSafeInteger(value) || value < min || value > max) throw new Error('INVALID_LOCAL_COORDINATOR_OPTIONS');
  return value;
};
const busy = (error: unknown) => error instanceof Error && 'errcode' in error &&
  [5, 6].includes(Number(error.errcode) & 255);

/** Optional single-host coordination through a dedicated SQLite database on a local disk. */
export class LocalInferenceCoordinator {
  private readonly db: DatabaseSync;
  private readonly concurrency: number;
  private readonly leaseMs: number;
  private readonly waitTimeoutMs: number;
  private readonly pollMs: number;
  private readonly active = new Set<() => void>();
  private readonly shutdown = new AbortController();

  constructor(options: LocalInferenceCoordinatorOptions) {
    if (typeof options.databasePath !== 'string' || !options.databasePath || options.databasePath === ':memory:') {
      throw new Error('INVALID_LOCAL_COORDINATOR_OPTIONS');
    }
    this.concurrency = safeInteger(options.concurrency, 1, 1, 4);
    this.leaseMs = safeInteger(options.leaseMs, 15_000, 500, 120_000);
    this.waitTimeoutMs = safeInteger(options.waitTimeoutMs, 30_000, 100, 300_000);
    this.pollMs = safeInteger(options.pollMs, 100, 10, 1000);
    try { this.db = new DatabaseSync(options.databasePath); }
    catch { throw new Error('LOCAL_COORDINATOR_UNAVAILABLE'); }
    try {
      // Schema initialization can race another process starting or renewing.
      // Bound this one-time bootstrap wait, then keep all runtime operations nonblocking.
      this.db.exec(`PRAGMA busy_timeout=1000;
        CREATE TABLE IF NOT EXISTS inference_resources (
          resource TEXT PRIMARY KEY, capacity INTEGER NOT NULL CHECK(capacity BETWEEN 1 AND 4));
        CREATE TABLE IF NOT EXISTS inference_leases (
          resource TEXT NOT NULL, slot INTEGER NOT NULL, owner TEXT NOT NULL, expires_ms INTEGER NOT NULL,
          PRIMARY KEY(resource, slot));
        PRAGMA busy_timeout=0;`);
    } catch { this.db.close(); throw new Error('LOCAL_COORDINATOR_UNAVAILABLE'); }
  }

  private resourceKey(resource: string): string {
    if (typeof resource !== 'string' || !resource.length || Buffer.byteLength(resource, 'utf8') > 1024 || /[\u0000-\u001f\u007f]/u.test(resource)) {
      throw new Error('INVALID_LOCAL_COORDINATOR_RESOURCE');
    }
    return createHash('sha256').update(resource).digest('hex');
  }

  private claim(resource: string, owner: string): number | undefined {
    let transaction = false;
    try {
      // Contenders usually find every slot occupied. Avoid taking a write lock
      // in that case so the current owner can renew without contention. The
      // transaction below still makes the authoritative allocation decision.
      const availability = this.db.prepare(`SELECT capacity, (SELECT count(*) FROM inference_leases
        WHERE resource=? AND expires_ms>${NOW}) AS occupied FROM inference_resources WHERE resource=?`)
        .get(resource, resource) as { capacity: number; occupied: number } | undefined;
      if (availability?.capacity === this.concurrency && availability.occupied >= this.concurrency) return undefined;
      this.db.exec('BEGIN IMMEDIATE'); transaction = true;
      const existing = this.db.prepare('SELECT capacity FROM inference_resources WHERE resource=?').get(resource);
      if (!existing) {
        const count = this.db.prepare('SELECT count(*) AS count FROM inference_resources').get() as { count: number };
        if (count.count >= 256) throw new Error('LOCAL_COORDINATOR_RESOURCE_LIMIT');
        this.db.prepare('INSERT INTO inference_resources(resource,capacity) VALUES (?,?)').run(resource, this.concurrency);
      }
      const capacity = this.db.prepare('SELECT capacity FROM inference_resources WHERE resource=?').get(resource) as { capacity: number };
      if (capacity.capacity !== this.concurrency) throw new Error('LOCAL_COORDINATOR_CAPACITY_MISMATCH');
      this.db.prepare(`DELETE FROM inference_leases WHERE resource=? AND expires_ms<=${NOW}`).run(resource);
      const rows = this.db.prepare('SELECT slot FROM inference_leases WHERE resource=?').all(resource) as Array<{ slot: number }>;
      const occupied = new Set(rows.map(row => row.slot));
      let slot: number | undefined;
      for (let i = 0; i < this.concurrency; i++) if (!occupied.has(i)) { slot = i; break; }
      if (slot !== undefined) this.db.prepare(`INSERT INTO inference_leases(resource,slot,owner,expires_ms) VALUES (?,?,?,${NOW}+?)`)
        .run(resource, slot, owner, this.leaseMs);
      this.db.exec('COMMIT'); transaction = false;
      return slot;
    } catch (error) {
      if (transaction) { try { this.db.exec('ROLLBACK'); } catch { /* The connection is unusable. */ } }
      if (busy(error)) return undefined;
      if (error instanceof Error && ['LOCAL_COORDINATOR_CAPACITY_MISMATCH', 'LOCAL_COORDINATOR_RESOURCE_LIMIT'].includes(error.message)) throw error;
      throw new Error('LOCAL_COORDINATOR_UNAVAILABLE');
    }
  }

  async acquire(resource: string, signal?: AbortSignal): Promise<CoordinatedInferenceLease> {
    const key = this.resourceKey(resource);
    const owner = randomUUID();
    const deadline = performance.now() + this.waitTimeoutMs;
    const stopped = () => this.shutdown.signal.aborted || signal?.aborted;
    while (true) {
      if (stopped()) throw new Error(this.shutdown.signal.aborted ? 'LOCAL_COORDINATOR_CLOSED' : 'LOCAL_COORDINATOR_CANCELLED');
      const claimStarted = performance.now();
      const slot = this.claim(key, owner);
      if (slot !== undefined) return this.createLease(key, slot, owner, claimStarted, signal);
      const remaining = deadline - performance.now();
      if (remaining <= 0) throw new Error('LOCAL_COORDINATOR_TIMEOUT');
      await new Promise<void>(resolve => {
        const finish = () => {
          clearTimeout(timer);
          signal?.removeEventListener('abort', finish);
          this.shutdown.signal.removeEventListener('abort', finish);
          resolve();
        };
        const timer = setTimeout(finish, Math.min(this.pollMs, remaining));
        signal?.addEventListener('abort', finish, { once: true });
        this.shutdown.signal.addEventListener('abort', finish, { once: true });
        if (stopped()) finish();
      });
    }
  }

  private createLease(resource: string, slot: number, owner: string, claimStarted: number, caller?: AbortSignal): CoordinatedInferenceLease {
    const controller = new AbortController();
    let ended = false;
    let timer: NodeJS.Timeout | undefined;
    // Start before the database write. This is a conservative bound used only
    // to decide how long a transient lock may be retried.
    let confirmedUntil = claimStarted + this.leaseMs;
    let nextRenewal = claimStarted + Math.floor(this.leaseMs / 3);
    const stop = (reason?: Error) => {
      if (ended) return;
      ended = true;
      if (timer) clearInterval(timer);
      caller?.removeEventListener('abort', cancel);
      this.active.delete(dispose);
      if (reason) controller.abort(reason);
    };
    // Caller cancellation stops renewal. The row expires naturally until release is explicitly called.
    const cancel = () => stop(new Error('LOCAL_COORDINATOR_CANCELLED'));
    const deleteOwnedRow = () => {
      try { this.db.prepare('DELETE FROM inference_leases WHERE resource=? AND slot=? AND owner=?').run(resource, slot, owner); }
      catch { /* Expiry safely reclaims the row if deletion fails. */ }
    };
    const dispose = () => {
      stop(new Error('LOCAL_COORDINATOR_CLOSED'));
      // Aborting a provider does not prove that its inference has settled. Keep
      // the slot until expiry so another process cannot immediately reuse it.
      // An explicit release before close still removes the owned row promptly.
    };
    const renew = (): 'owned' | 'busy' | 'lost' => {
      if (ended) return 'lost';
      const started = performance.now();
      try {
        const result = this.db.prepare(`UPDATE inference_leases SET expires_ms=${NOW}+? WHERE resource=? AND slot=? AND owner=? AND expires_ms>${NOW}`)
          .run(this.leaseMs, resource, slot, owner);
        if (result.changes === 1) {
          confirmedUntil = started + this.leaseMs;
          nextRenewal = started + Math.floor(this.leaseMs / 3);
          return 'owned';
        }
      } catch (error) {
        if (busy(error) && performance.now() < confirmedUntil) {
          nextRenewal = performance.now() + Math.min(25, Math.floor(this.leaseMs / 10));
          return 'busy';
        }
      }
      stop(new Error('LOCAL_COORDINATOR_LEASE_LOST'));
      return 'lost';
    };
    this.active.add(dispose);
    // Retry a transient lock promptly without extending the confirmed lease.
    timer = setInterval(() => { if (performance.now() >= nextRenewal) renew(); }, Math.min(50, Math.floor(this.leaseMs / 3)));
    timer.unref();
    caller?.addEventListener('abort', cancel, { once: true });
    if (caller?.aborted) cancel();
    return {
      signal: controller.signal,
      assertOwned: () => {
        const result = renew();
        if (result === 'owned') return;
        if (result === 'busy') {
          // A reserved write lock can prevent renewal while still allowing a
          // read. Require a fresh database proof before accepting ownership.
          try {
            const row = this.db.prepare(`SELECT 1 FROM inference_leases WHERE resource=? AND slot=? AND owner=? AND expires_ms>${NOW}`)
              .get(resource, slot, owner);
            if (row) return;
          } catch (error) {
            if (busy(error)) throw new Error('LOCAL_COORDINATOR_UNAVAILABLE');
          }
          stop(new Error('LOCAL_COORDINATOR_LEASE_LOST'));
        }
        throw controller.signal.reason ?? new Error('LOCAL_COORDINATOR_LEASE_LOST');
      },
      release: () => {
        // A stale owner can never delete a replacement owner's lease.
        stop(new Error('LOCAL_COORDINATOR_RELEASED'));
        deleteOwnedRow();
      }
    };
  }

  close(): void {
    if (this.shutdown.signal.aborted) return;
    this.shutdown.abort();
    for (const stop of [...this.active]) stop();
    this.db.close();
  }
}
