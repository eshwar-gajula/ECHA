import { createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import type { Store } from './storage.js';
import { containsLikelySecretContent } from './workspace-policy.js';
import { redactSecrets } from './secret-redaction.js';
import { isRemoteCapability, parseRemoteNumbers, validRemoteNumericResult, type RemoteCapability } from './remote-numeric-stats.js';
import { forgottenRemoteKey, isForgottenRemoteKey } from './remote-job-forgetting.js';

const LEASE_MS = 30_000;
const CLAIM_NONCE_MS = 120_000;
const hash = (value: string) => createHash('sha256').update(value).digest('hex');
const equalHash = (a: string, b: string) => /^[a-f0-9]{64}$/u.test(a) && /^[a-f0-9]{64}$/u.test(b) &&
  timingSafeEqual(Buffer.from(a, 'hex'), Buffer.from(b, 'hex'));
const secret = () => randomBytes(32).toString('base64url');
function claimNonceExpiry(nonce: string, now: number): number {
  if (typeof nonce !== 'string' || !/^\d{13}\.[A-Za-z0-9_-]{43}$/u.test(nonce)) throw new Error('INVALID_REMOTE_CLAIM');
  const issued = Number(nonce.slice(0, 13));
  if (issued > now + 5000 || issued + CLAIM_NONCE_MS <= now) throw new Error('REMOTE_CLAIM_STALE');
  return issued + CLAIM_NONCE_MS;
}
function claimLease(token: string, workerId: string, jobId: string, nonce: string): string {
  return createHmac('sha256', token).update(JSON.stringify(['echa-remote-claim-v1', workerId, jobId, nonce])).digest('base64url');
}
const safeText = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0 &&
  value.length <= 20_000 && !/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/u.test(value);
const safeJobText = (value: unknown): value is string => safeText(value) &&
  !containsLikelySecretContent(value) && redactSecrets(value) === value;
type WorkerRow = { id: string; project_id: string; token_hash: string; expires_at: string; revoked_at: string | null; work_type: RemoteCapability; capability: RemoteCapability; capacity: number };
type JobRow = { id: string; project_id: string; input: string; state: string; worker_id: string | null; lease_hash: string | null; lease_expires_at: string | null; result: string | null; work_type: RemoteCapability };
export type RemoteJobReview = { jobId: string; decision: 'cancel' | 'retry'; retryJobId: string | null; reviewedAt: string };
export const REMOTE_JOB_STATES = ['queued', 'leased', 'review', 'completed', 'cancelled'] as const;
export type RemoteJobState = typeof REMOTE_JOB_STATES[number];
export type RemoteJobPageQuery = { state: RemoteJobState; limit: number; before?: string };
const jobIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;

/** Reject ambiguous or unbounded query parameters before touching storage. */
export function parseRemoteJobPageQuery(params: URLSearchParams): RemoteJobPageQuery | undefined {
  if ([...params.keys()].some(key => !['state', 'limit', 'before'].includes(key)) ||
      ['state', 'limit', 'before'].some(key => params.getAll(key).length > 1)) return undefined;
  const state = params.get('state') ?? 'review', rawLimit = params.get('limit') ?? '50', before = params.get('before');
  if (!(REMOTE_JOB_STATES as readonly string[]).includes(state) || !/^(?:[1-9]|[1-9][0-9]|100)$/u.test(rawLimit) ||
      (before !== null && !jobIdPattern.test(before))) return undefined;
  return { state: state as RemoteJobState, limit: Number(rawLimit), ...(before ? { before } : {}) };
}

/** A deliberately narrow remote text-processing queue. Jobs have no tool or filesystem permissions. */
export class RemoteWorkers {
  constructor(private readonly store: Store, private readonly now: () => number = Date.now) {}
  /** Persist only bounded identifiers and lifecycle metadata. Never include
   * worker credentials, lease secrets, job text or results in the event feed. */
  private audit(projectId: string, type: 'queued' | 'leased' | 'completed' | 'review' | 'cancelled' | 'worker-revoked',
    jobId?: string, workerId?: string) {
    this.store.db.prepare('INSERT INTO events(id,scope_id,type,payload,created_at) VALUES(?,?,?,?,?)')
      .run(randomUUID(), projectId, 'remote.' + type, JSON.stringify({ ...(jobId ? { jobId } : {}), ...(workerId ? { workerId } : {}) }),
        new Date(this.now()).toISOString());
  }
  private transaction<T>(fn: () => T): T {
    this.store.db.exec('BEGIN IMMEDIATE');
    try { const value = fn(); this.store.db.exec('COMMIT'); return value; }
    catch (error) { this.store.db.exec('ROLLBACK'); throw error; }
  }
  private requireCloud(projectId: string) {
    const policy = this.store.getProjectPrivacyPolicy(projectId);
    if (!policy) throw new Error('PROJECT_NOT_FOUND');
    if (policy.privacy !== 'cloud-assisted') throw new Error('PROJECT_PRIVACY_RESTRICTED');
  }
  private authenticate(token: string): WorkerRow {
    if (!/^[A-Za-z0-9_-]{43}$/u.test(token)) throw new Error('WORKER_UNAUTHORIZED');
    const digest = hash(token);
    const row = this.store.db.prepare('SELECT * FROM remote_workers WHERE token_hash=?').get(digest) as WorkerRow | undefined;
    if (!row || row.revoked_at || Date.parse(row.expires_at) <= this.now() ||
        !timingSafeEqual(Buffer.from(row.token_hash, 'hex'), Buffer.from(digest, 'hex'))) throw new Error('WORKER_UNAUTHORIZED');
    this.requireCloud(row.project_id);
    if (!isRemoteCapability(row.work_type)) throw new Error('WORKER_UNAUTHORIZED');
    return { ...row, capability: row.work_type };
  }
  register(projectId: string, name: string, ttlSeconds: number, capacity = 20000, capability: RemoteCapability = 'text-summary') {
    if (typeof name !== 'string' || !name.trim() || !/^[\p{L}\p{N} ._-]{1,80}$/u.test(name) || !Number.isInteger(ttlSeconds) ||
        ttlSeconds < 60 || ttlSeconds > 86_400 || !Number.isInteger(capacity) || capacity < 1 || capacity > 20000 || !isRemoteCapability(capability)) throw new Error('INVALID_WORKER');
    return this.transaction(() => {
      this.requireCloud(projectId);
      const active = this.store.db.prepare('SELECT COUNT(*) AS count FROM remote_workers WHERE project_id=? AND revoked_at IS NULL AND expires_at>?')
        .get(projectId, new Date(this.now()).toISOString()) as { count: number };
      if (active.count >= 32) throw new Error('REMOTE_WORKER_LIMIT');
      const id = randomUUID(), token = secret(), createdAt = new Date(this.now()).toISOString();
      const expiresAt = new Date(this.now() + ttlSeconds * 1000).toISOString();
      this.store.db.prepare('INSERT INTO remote_workers(id,project_id,name,token_hash,expires_at,created_at,capability,capacity,work_type) VALUES(?,?,?,?,?,?,?,?,?)')
        .run(id, projectId, name.trim(), hash(token), expiresAt, createdAt, 'text-summary', capacity, capability);
      return { id, name: name.trim(), token, expiresAt, capability, capacity };
    });
  }
  list(projectId: string) {
    return this.store.db.prepare(`SELECT id,name,work_type AS capability,capacity,expires_at AS expiresAt,revoked_at AS revokedAt,last_seen_at AS lastSeenAt
      FROM remote_workers WHERE project_id=? ORDER BY created_at DESC`).all(projectId);
  }
  /** Only recently polling, unexpired workers are eligible for environment reporting. */
  onlineCapabilities(projectId: string): RemoteCapability[] {
    if (this.store.getProjectPrivacyPolicy(projectId)?.privacy !== 'cloud-assisted') return [];
    const now = this.now();
    const rows = this.store.db.prepare(`SELECT DISTINCT work_type AS capability FROM remote_workers WHERE project_id=? AND revoked_at IS NULL
      AND expires_at>? AND last_seen_at>? ORDER BY work_type`)
      .all(projectId, new Date(now).toISOString(), new Date(now - 60_000).toISOString()) as Array<{ capability: unknown }>;
    return rows.map(row => row.capability).filter(isRemoteCapability);
  }

  hasOnlineWorker(projectId: string): boolean {
    return this.onlineCapabilities(projectId).includes('text-summary');
  }
  revoke(projectId: string, workerId: string) {
    return this.transaction(() => {
      const prior = this.store.db.prepare('SELECT revoked_at FROM remote_workers WHERE project_id=? AND id=?')
        .get(projectId, workerId) as { revoked_at: string | null } | undefined;
      if (!prior) throw new Error('WORKER_NOT_FOUND');
      if (prior.revoked_at) return;
      const leased = this.store.db.prepare("SELECT id FROM remote_jobs WHERE project_id=? AND worker_id=? AND state='leased'")
        .all(projectId, workerId) as Array<{ id: string }>;
      const result = this.store.db.prepare('UPDATE remote_workers SET revoked_at=COALESCE(revoked_at,?) WHERE project_id=? AND id=?')
        .run(new Date(this.now()).toISOString(), projectId, workerId);
      if (!result.changes) throw new Error('WORKER_NOT_FOUND');
      this.store.db.prepare("UPDATE remote_jobs SET state='review',lease_hash=NULL,lease_expires_at=NULL,updated_at=? WHERE project_id=? AND worker_id=? AND state='leased'")
        .run(new Date(this.now()).toISOString(), projectId, workerId);
      for (const job of leased) this.audit(projectId, 'review', job.id, workerId);
      this.audit(projectId, 'worker-revoked', undefined, workerId);
    });
  }
  /** Invalidate outstanding remote access when a project is restricted. Work already sent cannot be recalled. */
  restrictProject(projectId: string) {
    return this.transaction(() => {
      const policy = this.store.getProjectPrivacyPolicy(projectId);
      if (!policy) throw new Error('PROJECT_NOT_FOUND');
      if (policy.privacy !== 'local-only') throw new Error('PROJECT_PRIVACY_NOT_RESTRICTED');
      const at = new Date(this.now()).toISOString();
      const workers = this.store.db.prepare('SELECT id FROM remote_workers WHERE project_id=? AND revoked_at IS NULL')
        .all(projectId) as Array<{ id: string }>;
      const jobs = this.store.db.prepare("SELECT id,worker_id FROM remote_jobs WHERE project_id=? AND state IN ('queued','leased')")
        .all(projectId) as Array<{ id: string; worker_id: string | null }>;
      this.store.db.prepare('UPDATE remote_workers SET revoked_at=COALESCE(revoked_at,?) WHERE project_id=?')
        .run(at, projectId);
      this.store.db.prepare(`UPDATE remote_jobs SET state='review',lease_hash=NULL,lease_expires_at=NULL,updated_at=?
        WHERE project_id=? AND state IN ('queued','leased')`).run(at, projectId);
      for (const job of jobs) this.audit(projectId, 'review', job.id, job.worker_id ?? undefined);
      for (const worker of workers) this.audit(projectId, 'worker-revoked', undefined, worker.id);
    });
  }
  enqueue(projectId: string, input: string, key: string, capability: RemoteCapability = 'text-summary') {
    // Match the worker's input boundary before persisting or disclosing a job.
    if (!isRemoteCapability(capability) || (capability === 'numeric-stats' && !parseRemoteNumbers(input)) || !safeJobText(input) ||
        typeof key !== 'string' || !/^[a-zA-Z0-9._:-]{1,128}$/u.test(key) ||
        containsLikelySecretContent(key) || redactSecrets(key) !== key) throw new Error('INVALID_REMOTE_JOB');
    return this.transaction(() => {
      this.requireCloud(projectId);
      if (this.store.db.prepare('SELECT 1 FROM remote_jobs WHERE project_id=? AND request_key=?')
        .get(projectId, forgottenRemoteKey(projectId, key))) throw new Error('REMOTE_JOB_CONFLICT');
      const prior = this.store.db.prepare('SELECT * FROM remote_jobs WHERE project_id=? AND request_key=?').get(projectId, key) as JobRow | undefined;
      if (prior) {
        if (prior.input !== input || prior.work_type !== capability) throw new Error('REMOTE_JOB_CONFLICT');
        return { id: prior.id, state: prior.state };
      }
      const active = this.store.db.prepare("SELECT COUNT(*) AS count FROM remote_jobs WHERE project_id=? AND state IN ('queued','leased','review')")
        .get(projectId) as { count: number };
      if (active.count >= 100) throw new Error('REMOTE_JOB_LIMIT');
      const id = randomUUID(), now = new Date(this.now()).toISOString();
      this.store.db.prepare("INSERT INTO remote_jobs(id,project_id,request_key,input,state,created_at,updated_at,required_capacity,work_type) VALUES(?,?,?,?,'queued',?,?,?,?)")
        .run(id, projectId, key, input, now, now, [...input].length, capability);
      this.audit(projectId, 'queued', id);
      return { id, state: 'queued' };
    });
  }
  private expire(projectId: string) {
    const now = new Date(this.now()).toISOString();
    const expired = this.store.db.prepare("SELECT id,worker_id FROM remote_jobs WHERE project_id=? AND state='leased' AND lease_expires_at<=?")
      .all(projectId, now) as Array<{ id: string; worker_id: string | null }>;
    this.store.db.prepare("UPDATE remote_jobs SET state='review',lease_hash=NULL,lease_expires_at=NULL,updated_at=? WHERE project_id=? AND state='leased' AND lease_expires_at<=?")
      .run(now, projectId, now);
    for (const job of expired) this.audit(projectId, 'review', job.id, job.worker_id ?? undefined);
  }
  /** Reconcile leases even when no owner is viewing the worker panel. */
  reconcileExpired(): number {
    return this.transaction(() => {
      const now = new Date(this.now()).toISOString();
      const projects = this.store.db.prepare(`SELECT DISTINCT project_id FROM remote_jobs
        WHERE state='leased' AND lease_expires_at<=? ORDER BY project_id LIMIT 100`).all(now) as Array<{ project_id: string }>;
      for (const project of projects) this.expire(project.project_id);
      return projects.length;
    });
  }
  jobs(projectId: string) {
    this.transaction(() => this.expire(projectId));
    return this.jobRows(projectId, '', [], 100);
  }

  /** Stable keyset pagination keeps older review decisions reachable even after
   * arbitrarily many newer jobs complete. Cursors are resolved within the project. */
  jobPage(projectId: string, query: RemoteJobPageQuery) {
    if (!(REMOTE_JOB_STATES as readonly string[]).includes(query.state) || !Number.isSafeInteger(query.limit) ||
        query.limit < 1 || query.limit > 100 || (query.before !== undefined && !jobIdPattern.test(query.before))) {
      throw new Error('INVALID_REMOTE_JOB_CURSOR');
    }
    return this.transaction(() => {
      this.expire(projectId);
      const cursor = query.before ? this.store.db.prepare('SELECT created_at FROM remote_jobs WHERE project_id=? AND id=? AND state=?')
        .get(projectId, query.before, query.state) as { created_at: string } | undefined : undefined;
      if (query.before && !cursor) throw new Error('INVALID_REMOTE_JOB_CURSOR');
      const rows = this.jobRows(projectId, cursor ? ' AND j.state=? AND (j.created_at,j.id)<(?,?)' : ' AND j.state=?',
        cursor ? [query.state, cursor.created_at, query.before!] : [query.state], query.limit + 1);
      const jobs = rows.slice(0, query.limit);
      return { jobs, nextBefore: rows.length > query.limit ? jobs.at(-1)!.id : null };
    });
  }

  private jobRows(projectId: string, condition: string, parameters: string[], limit: number) {
    const rows = this.store.db.prepare(`SELECT j.id,j.state,j.input,j.work_type AS capability,j.required_capacity AS requiredCapacity,j.worker_id AS workerId,
      j.result,j.request_key AS requestKey,j.created_at AS createdAt,j.updated_at AS updatedAt,r.decision,r.retry_job_id AS retryJobId,r.reviewed_at AS reviewedAt
      FROM remote_jobs j LEFT JOIN remote_job_reviews r ON r.project_id=j.project_id AND r.job_id=j.id
      WHERE j.project_id=?${condition} ORDER BY j.created_at DESC,j.id DESC LIMIT ?`).all(projectId, ...parameters, limit) as Array<{
        id: string; state: string; input: string; requiredCapacity: number; workerId: string | null; result: string | null;
        requestKey: string; createdAt: string; updatedAt: string; decision: 'cancel' | 'retry' | null; retryJobId: string | null; reviewedAt: string | null;
      }>;
    return rows.map(({ decision, retryJobId, reviewedAt, requestKey, ...job }) => ({
      ...job, forgotten: isForgottenRemoteKey(requestKey), input: safeJobText(job.input) ? job.input : '[Restricted content]',
      result: job.result === null || safeJobText(job.result) ? job.result : '[Restricted content]',
      review: decision && reviewedAt ? { jobId: job.id, decision, retryJobId, reviewedAt } as RemoteJobReview : null
    }));
  }
  claim(token: string, nonce?: string) {
    return this.transaction(() => {
      const worker = this.authenticate(token);
      this.expire(worker.project_id);
      const now = this.now(), at = new Date(now).toISOString();
      const nonceExpiry = nonce === undefined ? undefined : claimNonceExpiry(nonce, now);
      if (nonce !== undefined) {
        this.store.db.prepare('DELETE FROM remote_claim_receipts WHERE expires_at<=?').run(now);
        const receipt = this.store.db.prepare(`SELECT job_id FROM remote_claim_receipts
          WHERE project_id=? AND worker_id=? AND nonce=?`).get(worker.project_id, worker.id, nonce) as { job_id: string } | undefined;
        if (receipt) {
          const job = this.store.db.prepare('SELECT * FROM remote_jobs WHERE project_id=? AND id=?')
            .get(worker.project_id, receipt.job_id) as JobRow | undefined;
          const lease = claimLease(token, worker.id, receipt.job_id, nonce);
          if (!job || job.state !== 'leased' || job.worker_id !== worker.id || !job.lease_hash ||
              !equalHash(job.lease_hash, hash(lease)) || !job.lease_expires_at || Date.parse(job.lease_expires_at) <= now || !safeJobText(job.input) ||
              job.work_type !== worker.capability || (job.work_type === 'numeric-stats' && !parseRemoteNumbers(job.input))) {
            throw new Error('REMOTE_CLAIM_STALE');
          }
          return { id: job.id, input: job.input, capability: job.work_type, lease, expiresAt: job.lease_expires_at };
        }
      }
      this.store.db.prepare('UPDATE remote_workers SET last_seen_at=? WHERE id=?').run(at, worker.id);
      const busy = this.store.db.prepare("SELECT 1 FROM remote_jobs WHERE worker_id=? AND state='leased'").get(worker.id);
      if (busy) throw new Error('WORKER_BUSY');
      // Older databases may contain inputs accepted before the current privacy
      // checks. Quarantine them before any response can disclose their text.
      let job: JobRow | undefined;
      for (let checked = 0; checked < 100; checked++) {
        job = this.store.db.prepare("SELECT * FROM remote_jobs WHERE project_id=? AND state='queued' AND required_capacity<=? AND work_type=? ORDER BY created_at,id LIMIT 1")
          .get(worker.project_id, worker.capacity, worker.capability) as JobRow | undefined;
        if (!job || (safeJobText(job.input) && (job.work_type !== 'numeric-stats' || parseRemoteNumbers(job.input)))) break;
        this.store.db.prepare("UPDATE remote_jobs SET state='review',lease_hash=NULL,lease_expires_at=NULL,updated_at=? WHERE project_id=? AND id=?")
          .run(at, worker.project_id, job.id);
        this.audit(worker.project_id, 'review', job.id);
        job = undefined;
      }
      if (!job) return null;
      if (nonce !== undefined) {
        const count = this.store.db.prepare('SELECT COUNT(*) AS count FROM remote_claim_receipts WHERE project_id=? AND worker_id=?')
          .get(worker.project_id, worker.id) as { count: number };
        if (count.count >= 128) throw new Error('REMOTE_CLAIM_CAPACITY');
      }
      const lease = nonce === undefined ? secret() : claimLease(token, worker.id, job.id, nonce);
      const expiresAt = new Date(Math.min(now + LEASE_MS, Date.parse(worker.expires_at))).toISOString();
      this.store.db.prepare("UPDATE remote_jobs SET state='leased',worker_id=?,lease_hash=?,lease_expires_at=?,updated_at=? WHERE id=?")
        .run(worker.id, hash(lease), expiresAt, at, job.id);
      if (nonce !== undefined) this.store.db.prepare(`INSERT INTO remote_claim_receipts(project_id,worker_id,nonce,job_id,expires_at)
        VALUES(?,?,?,?,?)`).run(worker.project_id, worker.id, nonce, job.id, nonceExpiry!);
      this.audit(worker.project_id, 'leased', job.id, worker.id);
      return { id: job.id, input: job.input, capability: job.work_type, lease, expiresAt };
    });
  }
  private validateLease(token: string, jobId: string, lease: string): { worker: WorkerRow; job: JobRow } {
    const worker = this.authenticate(token);
    const job = this.store.db.prepare('SELECT * FROM remote_jobs WHERE project_id=? AND id=?').get(worker.project_id, jobId) as JobRow | undefined;
    if (!job || job.worker_id !== worker.id || job.state !== 'leased' || !job.lease_hash ||
        !/^[A-Za-z0-9_-]{43}$/u.test(lease) || !timingSafeEqual(Buffer.from(hash(lease), 'hex'), Buffer.from(job.lease_hash, 'hex')) ||
        !job.lease_expires_at || Date.parse(job.lease_expires_at) <= this.now()) throw new Error('REMOTE_LEASE_INVALID');
    return { worker, job };
  }
  heartbeat(token: string, jobId: string, lease: string) {
    return this.transaction(() => {
      const { worker } = this.validateLease(token, jobId, lease);
      const expiresAt = new Date(Math.min(this.now() + LEASE_MS, Date.parse(worker.expires_at))).toISOString();
      this.store.db.prepare('UPDATE remote_jobs SET lease_expires_at=?,updated_at=? WHERE id=?')
        .run(expiresAt, new Date(this.now()).toISOString(), jobId);
      this.store.db.prepare('UPDATE remote_workers SET last_seen_at=? WHERE id=?').run(new Date(this.now()).toISOString(), worker.id);
      return { expiresAt };
    });
  }

  /** Release failed processing to human review. A current, authenticated lease
   * is required and no result is accepted or queued for automatic replay. */
  abandon(token: string, jobId: string, lease: string) {
    return this.transaction(() => {
      const { worker } = this.validateLease(token, jobId, lease);
      this.store.db.prepare(`UPDATE remote_jobs SET state='review',lease_hash=NULL,lease_expires_at=NULL,updated_at=?
        WHERE project_id=? AND id=? AND state='leased'`).run(new Date(this.now()).toISOString(), worker.project_id, jobId);
      this.audit(worker.project_id, 'review', jobId, worker.id);
      return { id: jobId, state: 'review' as const };
    });
  }
  complete(token: string, jobId: string, lease: string, result: string) {
    // Remote output is untrusted. Never persist recognized credentials, even
    // when a worker bypasses the client-side checks. Keep the lease fenced.
    if (!safeText(result) || containsLikelySecretContent(result) || redactSecrets(result) !== result) throw new Error('INVALID_REMOTE_RESULT');
    return this.transaction(() => {
      const worker = this.authenticate(token);
      if (typeof lease !== 'string' || !/^[A-Za-z0-9_-]{43}$/u.test(lease)) throw new Error('REMOTE_LEASE_INVALID');
      const leaseHash = hash(lease), resultHash = hash(result);
      const receipt = this.store.db.prepare(`SELECT worker_id,lease_sha256,result_sha256 FROM remote_completion_receipts
        WHERE project_id=? AND job_id=?`).get(worker.project_id, jobId) as
        { worker_id: string; lease_sha256: string; result_sha256: string } | undefined;
      if (receipt) {
        const job = this.store.db.prepare('SELECT state,worker_id,result FROM remote_jobs WHERE project_id=? AND id=?')
          .get(worker.project_id, jobId) as JobRow | undefined;
        if (receipt.worker_id !== worker.id || !equalHash(receipt.lease_sha256, leaseHash) || receipt.result_sha256 !== resultHash ||
            !job || job.state !== 'completed' || job.worker_id !== worker.id || typeof job.result !== 'string' || hash(job.result) !== resultHash) {
          throw new Error('REMOTE_LEASE_INVALID');
        }
        return { id: jobId, state: 'completed' as const };
      }
      const { job } = this.validateLease(token, jobId, lease);
      if (job.work_type === 'numeric-stats' && !validRemoteNumericResult(job.input, result)) throw new Error('INVALID_REMOTE_RESULT');
      const completedAt = new Date(this.now()).toISOString();
      this.store.db.prepare("UPDATE remote_jobs SET state='completed',result=?,lease_hash=NULL,lease_expires_at=NULL,updated_at=? WHERE id=?")
        .run(result, completedAt, jobId);
      this.store.db.prepare(`INSERT INTO remote_completion_receipts(project_id,job_id,worker_id,lease_sha256,result_sha256,completed_at)
        VALUES(?,?,?,?,?,?)`).run(worker.project_id, jobId, worker.id, leaseHash, resultHash, completedAt);
      this.audit(worker.project_id, 'completed', jobId, worker.id);
      return { id: jobId, state: 'completed' as const };
    });
  }
  cancel(projectId: string, jobId: string) {
    return this.transaction(() => {
      const prior = this.store.db.prepare('SELECT state,cancelled_at AS cancelledAt FROM remote_cancellation_receipts WHERE project_id=? AND job_id=?')
        .get(projectId, jobId) as { state: 'cancelled' | 'review'; cancelledAt: string } | undefined;
      if (prior) return { jobId, ...prior };
      const job = this.store.db.prepare("SELECT state FROM remote_jobs WHERE project_id=? AND id=? AND state IN ('queued','leased')")
        .get(projectId, jobId) as { state: 'queued' | 'leased' } | undefined;
      if (!job) throw new Error('REMOTE_JOB_NOT_CANCELLABLE');
      const state = job.state === 'leased' ? 'review' as const : 'cancelled' as const;
      const cancelledAt = new Date(this.now()).toISOString();
      this.store.db.prepare('UPDATE remote_jobs SET state=?,lease_hash=NULL,lease_expires_at=NULL,updated_at=? WHERE project_id=? AND id=?')
        .run(state, cancelledAt, projectId, jobId);
      this.store.db.prepare('INSERT INTO remote_cancellation_receipts(project_id,job_id,state,cancelled_at) VALUES(?,?,?,?)')
        .run(projectId, jobId, state, cancelledAt);
      this.audit(projectId, state, jobId);
      return { jobId, state, cancelledAt };
    });
  }
  retryReviewed(projectId: string, jobId: string) {
    return this.transaction(() => {
      this.requireCloud(projectId);
      this.expire(projectId);
      const prior = this.reviewDecision(projectId, jobId);
      if (prior) {
        if (prior.decision !== 'retry' || !prior.retryJobId) throw new Error('REMOTE_JOB_CONFLICT');
        return { id: prior.retryJobId, state: 'queued' as const, review: prior };
      }
      const old = this.store.db.prepare("SELECT * FROM remote_jobs WHERE project_id=? AND id=? AND state='review'")
        .get(projectId, jobId) as JobRow | undefined;
      if (!old) throw new Error('REMOTE_JOB_NOT_CANCELLABLE');
      if (!safeJobText(old.input) || (old.work_type === 'numeric-stats' && !parseRemoteNumbers(old.input))) throw new Error('INVALID_REMOTE_JOB');
      const id = randomUUID(), at = new Date(this.now()).toISOString();
      // Internal keys cannot collide with the owner's request keys.
      this.store.db.prepare(`INSERT INTO remote_jobs(id,project_id,request_key,input,state,created_at,updated_at,required_capacity,work_type)
        VALUES(?,?,?,?,'queued',?,?,?,?)`).run(id, projectId, '!review:' + jobId, old.input, at, at, [...old.input].length, old.work_type);
      this.store.db.prepare("UPDATE remote_jobs SET state='cancelled',lease_hash=NULL,lease_expires_at=NULL,updated_at=? WHERE project_id=? AND id=?")
        .run(at, projectId, jobId);
      this.store.db.prepare("INSERT INTO remote_job_reviews(project_id,job_id,decision,retry_job_id,reviewed_at) VALUES(?,?,'retry',?,?)")
        .run(projectId, jobId, id, at);
      this.audit(projectId, 'queued', id);
      return { id, state: 'queued' as const, review: { jobId, decision: 'retry' as const, retryJobId: id, reviewedAt: at } };
    });
  }
  reviewDecision(projectId: string, jobId: string): RemoteJobReview | undefined {
    const row = this.store.db.prepare(`SELECT job_id AS jobId,decision,retry_job_id AS retryJobId,reviewed_at AS reviewedAt
      FROM remote_job_reviews WHERE project_id=? AND job_id=?`).get(projectId, jobId) as RemoteJobReview | undefined;
    return row ? { ...row } : undefined;
  }
  cancelReviewed(projectId: string, jobId: string): RemoteJobReview {
    return this.transaction(() => {
      const prior = this.reviewDecision(projectId, jobId);
      if (prior) {
        if (prior.decision !== 'cancel') throw new Error('REMOTE_JOB_CONFLICT');
        return prior;
      }
      this.expire(projectId);
      const at = new Date(this.now()).toISOString();
      const result = this.store.db.prepare(`UPDATE remote_jobs SET state='cancelled',lease_hash=NULL,
        lease_expires_at=NULL,updated_at=? WHERE project_id=? AND id=? AND state='review'`).run(at, projectId, jobId);
      if (!result.changes) throw new Error('REMOTE_JOB_NOT_CANCELLABLE');
      this.store.db.prepare("INSERT INTO remote_job_reviews(project_id,job_id,decision,retry_job_id,reviewed_at) VALUES(?,?,'cancel',NULL,?)")
        .run(projectId, jobId, at);
      this.audit(projectId, 'cancelled', jobId);
      return { jobId, decision: 'cancel', retryJobId: null, reviewedAt: at };
    });
  }
}
