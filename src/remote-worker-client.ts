import { setTimeout as delay } from 'node:timers/promises';
import { randomBytes } from 'node:crypto';
import { containsLikelySecretContent } from './workspace-policy.js';
import { redactSecrets } from './secret-redaction.js';
import { computeRemoteNumericStats, isRemoteCapability, parseRemoteNumbers, type RemoteCapability } from './remote-numeric-stats.js';

/** Extractive summary with no tools, network calls or filesystem access. */
export function summarizeRemoteText(input: string): string {
  const sentences = input.replace(/\s+/gu, ' ').trim().match(/[^.!?]+[.!?]+|[^.!?]+$/gu) ?? [];
  return sentences.slice(0, 5).map(sentence => sentence.trim()).join(' ').slice(0, 4000) || input.trim().slice(0, 4000);
}

export function workerEndpoint(value: string): URL {
  const url = new URL(value);
  const loopback = ['127.0.0.1', '[::1]'].includes(url.hostname);
  if ((url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback)) ||
      url.username || url.password || url.search || url.hash || url.pathname !== '/') throw new Error('WORKER_ENDPOINT_REQUIRES_TLS');
  return url;
}

export type WorkerExecutionOptions = {
  capability?: RemoteCapability;
  /** Optional bounded processor for compatible workers. It must honor cancellation. */
  process?: (input: string, signal: AbortSignal) => Promise<string>;
  heartbeatMs?: number;
  executionTimeoutMs?: number;
  /** Receives only a bounded code. Processor and transport messages may contain private data. */
  onJobFailure?: (code: WorkerJobFailure) => void;
};

export type WorkerJobFailure = 'WORKER_LEASE_LOST' | 'WORKER_COMPLETION_UNCERTAIN' |
  'WORKER_EXECUTION_TIMEOUT' | 'WORKER_PROCESSOR_UNRESPONSIVE' | 'INVALID_REMOTE_RESULT' | 'WORKER_PROCESSING_FAILED';

class UnresponsiveProcessorError extends Error {
  constructor() { super('WORKER_PROCESSOR_UNRESPONSIVE'); }
}

/** An aborted processor must settle before this worker accepts another job.
 * Otherwise the old operation can continue consuming resources in parallel. */
async function waitForProcessorStop(settled: Promise<void>): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([settled, new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => reject(new UnresponsiveProcessorError()), 500);
    })]);
  } finally { clearTimeout(timer); }
}

function jobFailureCode(error: unknown): WorkerJobFailure {
  if (error instanceof Error) {
    if (error.message === 'WORKER_LEASE_LOST' || error.message === 'WORKER_COMPLETION_UNCERTAIN' ||
        error.message === 'INVALID_REMOTE_RESULT') return error.message;
    if (error.name === 'TimeoutError') return 'WORKER_EXECUTION_TIMEOUT';
  }
  return 'WORKER_PROCESSING_FAILED';
}

// Only claim polling may be retried. A completion can have succeeded even if its
// response was lost, and an already claimed job remains fenced by the server.
class WorkerTransportError extends Error {
  constructor(readonly retryAfterMs?: number) { super('WORKER_REQUEST_FAILED'); }
}
class UncertainClaimResponseError extends WorkerTransportError {
  constructor() { super(); this.message = 'INVALID_WORKER_RESPONSE'; }
}

const MAX_CLAIM_BACKOFF_MS = 30_000;
// Matches the gateway's maximum nonce lifetime. A new nonce must never be
// substituted while an earlier request may already own a live lease.
const CLAIM_NONCE_LIFETIME_MS = 120_000;

/** Parse only delta-seconds or an HTTP date, and never let a server postpone
 * recovery indefinitely. The caller's cancellation still interrupts the wait. */
export function workerRetryAfter(value: string | null, now = Date.now()): number | undefined {
  if (!value || value.length > 64) return undefined;
  const trimmed = value.trim();
  let ms: number;
  if (/^\d{1,10}$/u.test(trimmed)) ms = Number(trimmed) * 1000;
  else if (/^(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun), \d{2} (?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) \d{4} \d{2}:\d{2}:\d{2} GMT$/u.test(trimmed)) {
    const date = Date.parse(trimmed);
    if (!Number.isFinite(date) || new Date(date).toUTCString() !== trimmed) return undefined;
    ms = date - now;
  } else return undefined;
  return Math.min(MAX_CLAIM_BACKOFF_MS, Math.max(0, ms));
}

/** Equal jitter spreads reconnects while retaining a minimum retry interval. */
export function workerClaimBackoff(failures: number, retryAfterMs?: number, random = Math.random()): number {
  const ceiling = Math.min(MAX_CLAIM_BACKOFF_MS, 1000 * 2 ** Math.min(Math.max(0, Math.floor(failures)), 5));
  const jittered = Math.floor(ceiling / 2 + ceiling / 2 * Math.min(1, Math.max(0, random)));
  return Math.min(MAX_CLAIM_BACKOFF_MS, Math.max(jittered, retryAfterMs ?? 0));
}

function exactFields(value: Record<string, unknown>, fields: readonly string[]): boolean {
  const keys = Object.keys(value);
  return keys.length === fields.length && keys.every(key => fields.includes(key));
}

function privateText(value: string): boolean {
  return containsLikelySecretContent(value) || redactSecrets(value) !== value;
}

type ClaimedJob = { id: string; input: string; capability: RemoteCapability; lease: string; expiresAt: string };
function validLeaseTimestamp(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/u.test(value)) return false;
  const time = Date.parse(value);
  return Number.isFinite(time) && new Date(time).toISOString() === value;
}
function validClaimedJob(value: unknown): value is ClaimedJob {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const job = value as Record<string, unknown>;
  return exactFields(job, ['id', 'input', 'capability', 'lease', 'expiresAt']) &&
    typeof job.id === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(job.id) &&
    isRemoteCapability(job.capability) && typeof job.input === 'string' && !!job.input.trim() && job.input.length <= 20_000 &&
    (job.capability !== 'numeric-stats' || !!parseRemoteNumbers(job.input)) &&
    !/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/u.test(job.input) && !privateText(job.input) &&
    typeof job.lease === 'string' && /^[A-Za-z0-9_-]{43}$/u.test(job.lease) && validLeaseTimestamp(job.expiresAt);
}

/** Bound even a transport adapter that ignores its AbortSignal. Late settlements
 * are observed by the promise handlers and cannot revive a cancelled request. */
function untilAborted<T>(operation: Promise<T>, signal: AbortSignal, onLate?: (value: T) => void): Promise<T> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const abort = () => { if (!settled) { settled = true; reject(signal.reason); } };
    signal.addEventListener('abort', abort, { once: true });
    operation.then(value => {
      signal.removeEventListener('abort', abort);
      if (settled) { onLate?.(value); return; }
      settled = true; resolve(value);
    }, error => {
      signal.removeEventListener('abort', abort);
      if (!settled) { settled = true; reject(error); }
    });
    if (signal.aborted) abort();
  });
}

/** Lease timestamps are server-issued UTC instants. Fail closed on malformed
 * or expired acknowledgements and cap local monitoring if clocks differ. */
function leaseDeadline(value: unknown): number {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/u.test(value)) throw new Error('WORKER_LEASE_LOST');
  const expires = Date.parse(value);
  if (!Number.isFinite(expires) || new Date(expires).toISOString() !== value || expires <= Date.now()) throw new Error('WORKER_LEASE_LOST');
  return Math.min(expires, Date.now() + 30_000);
}

export async function runRemoteWorker(endpoint: string, token: string, signal: AbortSignal,
  fetcher: typeof fetch = fetch, once = false, options: WorkerExecutionOptions = {}): Promise<void> {
  const origin = workerEndpoint(endpoint).origin;
  const capability = options.capability ?? 'text-summary';
  if (!isRemoteCapability(capability) || (capability === 'numeric-stats' && options.process)) throw new Error('INVALID_WORKER_CONFIGURATION');
  if (!/^[A-Za-z0-9_-]{43}$/u.test(token)) throw new Error('INVALID_WORKER_TOKEN');
  const heartbeatMs = options.heartbeatMs ?? 8000, executionTimeoutMs = options.executionTimeoutMs ?? 60_000;
  if (!Number.isSafeInteger(heartbeatMs) || heartbeatMs < 1 || heartbeatMs > 10_000 ||
      !Number.isSafeInteger(executionTimeoutMs) || executionTimeoutMs < 1 || executionTimeoutMs > 120_000) {
    throw new Error('INVALID_WORKER_CONFIGURATION');
  }
  const post = async (path: string, body: object, requestSignal: AbortSignal = signal) => {
    const transportSignal = AbortSignal.any([requestSignal, AbortSignal.timeout(10_000)]);
    let response: Response;
    try {
      transportSignal.throwIfAborted();
      response = await untilAborted(fetcher(origin + path, { method: 'POST', redirect: 'error',
        headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
        body: JSON.stringify(body), signal: transportSignal }), transportSignal,
      late => { void late.body?.cancel().catch(() => {}); });
    } catch {
      requestSignal.throwIfAborted();
      throw new WorkerTransportError();
    }
    if (!response.ok) {
      void response.body?.cancel().catch(() => {});
      if (path === '/worker/v1/claim' && response.status === 422) throw new Error('WORKER_CLAIM_CLOCK_OR_NONCE_STALE');
      // A distinct active claim indicates another process is using this worker
      // credential. Stop instead of polling indefinitely or taking its work.
      if (path === '/worker/v1/claim' && response.status === 409) throw new Error('WORKER_CLAIM_BUSY');
      if (response.status === 429 || response.status >= 500) throw new WorkerTransportError(workerRetryAfter(response.headers.get('retry-after')));
      throw new Error(response.status === 401 ? 'WORKER_UNAUTHORIZED' : 'WORKER_REQUEST_FAILED');
    }
    // A successful claim may have acquired a lease before a proxy damaged the
    // response. Treat every malformed body as uncertain and retry the same
    // nonce, including failures detected before reading the body.
    const invalidBody = () => path === '/worker/v1/claim'
      ? new UncertainClaimResponseError() : new Error('INVALID_WORKER_RESPONSE');
    const length = response.headers.get('content-length');
    if (length !== null && (!/^\d+$/u.test(length) || Number(length) > 128_000)) {
      void response.body?.cancel().catch(() => {});
      throw invalidBody();
    }
    const reader = response.body?.getReader();
    if (!reader) throw invalidBody();
    const chunks: Uint8Array[] = [];
    let bytes = 0;
    try {
      for (;;) {
        const part = await untilAborted(reader.read(), transportSignal);
        if (part.done) break;
        bytes += part.value.byteLength;
        if (bytes > 128_000) throw invalidBody();
        chunks.push(part.value);
      }
    } catch (error) {
      requestSignal.throwIfAborted();
      if (error instanceof UncertainClaimResponseError ||
          (error instanceof Error && error.message === 'INVALID_WORKER_RESPONSE')) throw error;
      throw new WorkerTransportError();
    } finally { void reader.cancel().catch(() => {}); reader.releaseLock(); }
    let parsed: unknown;
    try { parsed = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks))); }
    catch {
      // A successful claim may already have committed even if its JSON was
      // truncated. Retry only with the same nonce, and only within the limit.
      if (path === '/worker/v1/claim') throw new UncertainClaimResponseError();
      throw new Error('INVALID_WORKER_RESPONSE');
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) ||
        (path === '/worker/v1/claim' && !exactFields(parsed as Record<string, unknown>, ['job']))) {
      if (path === '/worker/v1/claim') throw new UncertainClaimResponseError();
      throw new Error('INVALID_WORKER_RESPONSE');
    }
    return parsed as Record<string, unknown>;
  };
  let claimFailures = 0, jobFailures = 0;
  let claimNonce: string | undefined, claimStartedAt = 0, malformedClaims = 0;
  for (;;) {
    signal.throwIfAborted();
    let response: Record<string, unknown>;
    try {
      if (!claimNonce) {
        claimStartedAt = performance.now();
        claimNonce = `${Date.now()}.${randomBytes(32).toString('base64url')}`;
      } else if (performance.now() - claimStartedAt >= CLAIM_NONCE_LIFETIME_MS) {
        throw new Error('WORKER_CLAIM_CLOCK_OR_NONCE_STALE');
      }
      response = await post('/worker/v1/claim', { nonce: claimNonce });
      // A privacy violation is a definitive rejection, even if the rest of
      // the response is malformed. Never retry a secret-shaped payload.
      if (response.job && typeof response.job === 'object' && 'input' in response.job &&
          typeof response.job.input === 'string' && privateText(response.job.input)) throw new Error('INVALID_WORKER_JOB');
      // The gateway may already have committed a lease even if a proxy or
      // adapter returned a damaged nested job. Recover only with this nonce.
      if (response.job !== null && !validClaimedJob(response.job)) throw new UncertainClaimResponseError();
      claimFailures = 0;
      claimNonce = undefined;
      malformedClaims = 0;
    } catch (error) {
      if (error instanceof UncertainClaimResponseError) malformedClaims++;
      if (!(error instanceof WorkerTransportError) || (once && !(error instanceof UncertainClaimResponseError)) ||
          malformedClaims >= 2) throw error;
      // Even multiple lost responses may follow a committed claim. Reuse the
      // exact nonce until it expires so the gateway can return the same lease.
      // Starting a new claim would conflict with this worker's own lease.
      const backoff = workerClaimBackoff(claimFailures++, error.retryAfterMs);
      const remaining = CLAIM_NONCE_LIFETIME_MS - (performance.now() - claimStartedAt);
      if (remaining <= 0) throw new Error('WORKER_CLAIM_CLOCK_OR_NONCE_STALE');
      await delay(Math.min(backoff, remaining), undefined, { signal });
      continue;
    }
    if (response.job !== null) {
      if (!validClaimedJob(response.job) || response.job.capability !== capability) throw new Error('INVALID_WORKER_JOB');
      const job = response.job;
      let completionSubmitted = false;
      let safeToAbandon = true;
      try {
        const execution = new AbortController();
        const stopHeartbeat = new AbortController();
        const workSignal = AbortSignal.any([signal, execution.signal, AbortSignal.timeout(executionTimeoutMs)]);
        const heartbeatSignal = AbortSignal.any([workSignal, stopHeartbeat.signal]);
        let deadline = leaseDeadline(job.expiresAt);
        let leaseTimer: ReturnType<typeof setTimeout> | undefined;
        const armLease = () => {
          clearTimeout(leaseTimer);
          leaseTimer = setTimeout(() => execution.abort(new Error('WORKER_LEASE_LOST')), Math.max(0, deadline - Date.now()));
        };
        armLease();
        const heartbeat = (async () => {
          try {
            for (;;) {
              await delay(heartbeatMs, undefined, { signal: heartbeatSignal });
              const renew = () => post('/worker/v1/jobs/' + job.id + '/heartbeat', { lease: job.lease }, heartbeatSignal);
              let renewal: Record<string, unknown>;
              try { renewal = await renew(); }
              catch (error) {
                // A lost renewal response never extends our local deadline.
                // Retry once only while the previously acknowledged lease is live.
                if (!(error instanceof WorkerTransportError) || heartbeatSignal.aborted || Date.now() >= deadline) throw error;
                const wait = Math.max(100, error.retryAfterMs ?? 0);
                if (wait >= deadline - Date.now()) throw error;
                await delay(wait, undefined, { signal: heartbeatSignal });
                if (Date.now() >= deadline) throw new Error('WORKER_LEASE_LOST');
                renewal = await renew();
              }
              if (!exactFields(renewal, ['expiresAt'])) throw new Error('INVALID_WORKER_RESPONSE');
              // A response arriving after the previous lease expired cannot revive it.
              if (Date.now() >= deadline) throw new Error('WORKER_LEASE_LOST');
              deadline = leaseDeadline(renewal.expiresAt);
              armLease();
            }
          } catch {
            if (!stopHeartbeat.signal.aborted && !workSignal.aborted) execution.abort(new Error('WORKER_LEASE_LOST'));
          }
        })();
        let result: string;
        try {
          workSignal.throwIfAborted();
          const processor = capability === 'numeric-stats' ? async (input: string) => computeRemoteNumericStats(input) :
            options.process ?? (async (input: string) => summarizeRemoteText(input));
          safeToAbandon = false;
          const processing = Promise.resolve().then(() => { workSignal.throwIfAborted(); return processor(job.input as string, workSignal); });
          const settled = processing.then(() => { safeToAbandon = true; }, () => { safeToAbandon = true; });
          try {
            result = await untilAborted(processing, workSignal);
          } catch (error) {
            // Shutdown and recoverable failures both require bounded settlement
            // before relinquishing the lease. An unresponsive processor remains
            // fenced until expiry and must never be requeued automatically.
            if (workSignal.aborted) await waitForProcessorStop(settled);
            throw error;
          }
          workSignal.throwIfAborted();
        } finally {
          stopHeartbeat.abort();
          await heartbeat;
          clearTimeout(leaseTimer);
        }
        if (Date.now() >= deadline) throw new Error('WORKER_LEASE_LOST');
        workSignal.throwIfAborted();
        if (typeof result !== 'string' || !result.trim() || result.length > 20_000 ||
            /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/u.test(result) || privateText(result)) throw new Error('INVALID_REMOTE_RESULT');
        // Only resend the identical completion after a transport failure or
        // malformed successful acknowledgment. The
        // server authenticates the worker and checks its durable receipt; the
        // processor is never invoked again for this job.
        const completion = { lease: job.lease, result };
        let acknowledged = false;
        for (let attempt = 0; attempt < 2; attempt++) {
          try {
            completionSubmitted = true;
            const receipt = await post('/worker/v1/jobs/' + job.id + '/complete', completion);
            if (!exactFields(receipt, ['id', 'state']) || receipt.id !== job.id || receipt.state !== 'completed') throw new Error('INVALID_WORKER_RESPONSE');
            acknowledged = true;
            break;
          } catch (error) {
            const uncertainResponse = error instanceof WorkerTransportError ||
              (error instanceof Error && error.message === 'INVALID_WORKER_RESPONSE');
            if (!uncertainResponse || attempt !== 0 || signal.aborted) break;
            try { await delay(100, undefined, { signal }); } catch { break; }
          }
        }
        if (!acknowledged) throw new Error('WORKER_COMPLETION_UNCERTAIN');
        jobFailures = 0;
      } catch (error) {
        // Before submitting a result, release the exact lease to review on a
        // best-effort basis. A lost completion response must never be abandoned
        // because the server may already have committed the result.
        if (!completionSubmitted && safeToAbandon) {
          try {
            const receipt = await post('/worker/v1/jobs/' + job.id + '/abandon', { lease: job.lease },
              AbortSignal.timeout(2000));
            if (!exactFields(receipt, ['id', 'state']) || receipt.id !== job.id || receipt.state !== 'review') {
              throw new Error('INVALID_WORKER_RESPONSE');
            }
          } catch { /* Expiry still moves the lease to review if release fails. */ }
        }
        if (error instanceof UnresponsiveProcessorError || (error instanceof Error && error.message === 'WORKER_PROCESSOR_UNRESPONSIVE')) {
          try { options.onJobFailure?.('WORKER_PROCESSOR_UNRESPONSIVE'); } catch { /* reporting cannot stop shutdown */ }
          throw error;
        }
        signal.throwIfAborted();
        if (once) throw error;
        // An interrupted lease is never executed again here. The gateway moves
        // it to review on expiry, or retains its completion receipt if the
        // acknowledgement was lost. Keep the worker available for other jobs.
        try { options.onJobFailure?.(jobFailureCode(error)); } catch { /* reporting cannot stop recovery */ }
        await delay(workerClaimBackoff(jobFailures++), undefined, { signal });
        continue;
      }
    }
    if (once) return;
    await delay(2000, undefined, { signal });
  }
}
