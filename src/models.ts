import { isJsonObject, validateJsonSchema } from './json-schema.js';
import { prepareStructuredToolFallback } from './structured-tool-fallback.js';
import { budgetOllamaContext } from './ollama-context-budget.js';
import { ollamaToolTranscript } from './ollama-tool-transcript.js';
import { OpenAIResponsesAdapter } from './openai-responses.js';
import { OllamaVisionAdapter, type LocalVisionModel, type VisionImage } from './ollama-vision.js';
import { SPECIALIST_ROLE_VALUES, type SpecialistRole } from './specialists.js';
import type { DiagnosticUsage, FinishDiagnosticSpan, LocalDiagnostics } from './local-diagnostics.js';
import { ProviderCircuitBreaker, type CircuitPermit } from './provider-circuit-breaker.js';
import type { CapabilitySource, CatalogHealth, ModelCatalogHistory } from './model-catalog-history.js';
import { InferenceAdmission, type InferenceLease, type InferencePriority } from './inference-admission.js';
import { LocalInferenceCoordinator } from './local-inference-coordinator.js';
import { ObservedModelRouting } from './observed-model-routing.js';
import { QualityModelRouting } from './quality-model-routing.js';
import { isAbsolute } from 'node:path';
import { AsyncLocalStorage } from 'node:async_hooks';
import { createHash } from 'node:crypto';
import { inspectModelCapabilities, recentCapabilityReport, type ModelCapabilityReport } from './model-capability-probe.js';
import { modelProvenance, type ModelProvenance } from './model-provenance.js';
import { canRetryOllamaOnCpu, nativeOllamaPayload, normalizeOllamaCompletion, ollamaGenerationEndpoint, ollamaInstalledModelBytes,
  ollamaNdjsonToSse, ollamaOptionsFromEnvironment, validateOllamaOptions, type OllamaGenerationOptions } from './ollama-generation.js';

export type Privacy = 'local-only' | 'cloud-assisted';
export type ProviderKind = 'local' | 'cloud-gateway';
export type ModelCapability = 'chat' | 'tools' | 'vision' | 'audio' | 'embedding' | 'structured-output' | 'reasoning-effort';
export type ReasoningEffort = 'none' | 'minimal' | 'low' | 'medium' | 'high' | 'xhigh' | 'max';
export type ModelCapabilityDeclaration = { capabilities: ModelCapability[]; reasoningEfforts?: ReasoningEffort[]; structuredToolFallback?: boolean };
export type ProviderConfig = { id: string; kind: ProviderKind; baseUrl: string; apiKey?: string; protocol?: 'openai-responses';
  ollamaOptions?: OllamaGenerationOptions; modelCapabilities?: Record<string, ModelCapabilityDeclaration>;
  catalogProbeTimeoutMs?: number };
export type Model = { id: string; providerId: string; kind: ProviderKind; capabilities?: ModelCapability[]; reasoningEfforts?: ReasoningEffort[]; structuredToolFallback?: boolean; capabilitySource?: CapabilitySource;
  /** Installed Ollama manifest identity, obtained from the local tags endpoint. */
  localModelDigest?: string;
  /** Runtime-only evidence on automatic selections. Catalog responses never include this field. */
  routingCapabilityEvidence?: { source: 'explicit-native-probe'; checkedAt: string } };
export type Probe = { providerId: string; status: 'available' | 'auth-required' | 'unavailable'; models: Model[]; health?: CatalogHealth };
export type Tool = { type: 'function'; function: { name: string; description?: string; parameters: Record<string, unknown> } };
export type StructuredOutputFormat = { name: string; schema: Record<string, unknown> };
export type SpecialistModelRoute = { providerId?: string; model?: string };

const MAX_MODEL_CATALOG_BYTES = 2_000_000;
const MAX_PROVIDER_MODELS = 10_000;
const MAX_MODEL_ID_LENGTH = 256;
const REASONING_EFFORTS: readonly ReasoningEffort[] = ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'];
// The current Responses adapter accepts text messages; do not advertise modalities
// until their request shapes and user-facing paths are implemented end to end.
const OPENAI_RESPONSES_CAPABILITIES = new Set<ModelCapability>(['chat', 'tools', 'structured-output', 'reasoning-effort']);
type CapabilityRequirement = ModelCapability | ModelCapability[];
function routingWorkload(operation: string, capability: CapabilityRequirement, effort?: ReasoningEffort): string {
  return JSON.stringify([operation, [...(Array.isArray(capability) ? capability : [capability])].sort(), effort ?? null]);
}
function observedIdentity(model: Model) { return { providerId: model.providerId, modelId: model.id }; }
export type ModelRegistryOptions = { probeTimeoutMs?: number; requestTimeoutMs?: number; retryDelayMs?: number; maxRoutes?: number;
  specialistModelRoutes?: Partial<Record<SpecialistRole, SpecialistModelRoute>>; diagnostics?: LocalDiagnostics;
  circuitBreaker?: ProviderCircuitBreaker; admission?: InferenceAdmission; localCoordinator?: LocalInferenceCoordinator;
  catalogHistory?: ModelCatalogHistory };

type RegistryInferenceLease = InferenceLease & { signal: AbortSignal; assertOwned(): void };

/** Group aliases of a local service by origin, independent of model and provider IDs. */
export function localInferenceResource(baseUrl: string): string {
  let url: URL;
  try { url = new URL(baseUrl); } catch { throw new Error('INVALID_LOCAL_INFERENCE_ORIGIN'); }
  if (!['http:', 'https:'].includes(url.protocol) || !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) ||
      url.username || url.password || url.search || url.hash) throw new Error('INVALID_LOCAL_INFERENCE_ORIGIN');
  if (url.hostname === 'localhost') url.hostname = '127.0.0.1';
  return `local-inference:${url.origin}`;
}

/** Local-only discovery and inference must never send requests to a remote host. */
function isLoopbackLocalProvider(config: ProviderConfig): boolean {
  if (config.kind !== 'local') return false;
  try { localInferenceResource(config.baseUrl); return true; } catch { return false; }
}

function isOllamaProvider(config: ProviderConfig): boolean {
  return config.kind === 'local' && (['ollama', 'ollama-custom'].includes(config.id) || !!config.ollamaOptions);
}

/** Extract only bounded numeric usage from provider responses. */
function diagnosticUsage(result: unknown): DiagnosticUsage {
  if (!isJsonObject(result) || !isJsonObject(result.usage)) return {};
  const usage = result.usage;
  const count = (value: unknown): number | undefined => typeof value === 'number' && Number.isSafeInteger(value) &&
    value >= 0 && value <= 1_000_000_000 ? value : undefined;
  return { inputTokens: count(usage.input_tokens ?? usage.prompt_tokens),
    outputTokens: count(usage.output_tokens ?? usage.completion_tokens) };
}

function circuitFailure(error: unknown): boolean {
  if (error instanceof ProviderAttemptLimitError) return false;
  if (error && typeof error === 'object' && 'status' in error && typeof error.status === 'number') {
    return [401, 403, 408, 429].includes(error.status) || error.status >= 500;
  }
  const message = error instanceof Error ? error.message : '';
  if (message.startsWith('LOCAL_COORDINATOR_')) return false;
  if (message === 'INVALID_STRUCTURED_OUTPUT' || message === 'INVALID_STRUCTURED_TOOL_OUTPUT' ||
      message === 'STRUCTURED_TOOL_CATALOG_INVALID' || message === 'STRUCTURED_OUTPUT_UNSUPPORTED' ||
      message === 'TASK_PLAN_MODEL_CALL_BUDGET') return false;
  const status = /^PROVIDER_HTTP_(\d{3})$/u.exec(message);
  return !status || [401, 403, 408, 429].includes(Number(status[1])) || Number(status[1]) >= 500;
}

/** A busy local resource may be bypassed only through an already eligible route. */
function retryableAdmissionFailure(error: unknown): error is Error {
  return error instanceof Error && ['LOCAL_COORDINATOR_TIMEOUT', 'INFERENCE_QUEUE_FULL', 'INFERENCE_QUEUE_TIMEOUT'].includes(error.message);
}

/** Keep a half-open permit until the stream completes, fails or is cancelled. */
function circuitStream(response: Response, permit: CircuitPermit, signal: AbortSignal, callerSignal?: AbortSignal): Response {
  if (!response.body) { permit.finish('failure'); return response; }
  const reader = response.body.getReader();
  const coordinationLost = () => signal.aborted && signal.reason instanceof Error && signal.reason.message.startsWith('LOCAL_COORDINATOR_');
  const onAbort = () => permit.finish(callerSignal?.aborted || coordinationLost() ? 'ignored' : 'failure');
  if (signal.aborted) onAbort();
  else signal.addEventListener('abort', onAbort, { once: true });
  const finish = (outcome: 'success' | 'failure' | 'ignored') => {
    signal.removeEventListener('abort', onAbort);
    permit.finish(outcome);
  };
  const body = new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const part = await reader.read();
        if (part.done) { finish(signal.aborted ? callerSignal?.aborted || coordinationLost() ? 'ignored' : 'failure' : 'success'); controller.close(); }
        else controller.enqueue(part.value);
      } catch (error) { finish(callerSignal?.aborted || coordinationLost() ? 'ignored' : 'failure'); controller.error(error); }
    },
    async cancel(reason) { finish('ignored'); await reader.cancel(reason); }
  });
  return new Response(body, { status: response.status, statusText: response.statusText, headers: response.headers });
}

/** Keep admission occupied until a streaming response settles, including an unconsumed aborted stream. */
function admittedStream(response: Response, lease: RegistryInferenceLease, signal?: AbortSignal, callerSignal?: AbortSignal): Response {
  if (!response.body) { lease.release(); return response; }
  const reader = response.body.getReader();
  let output: ReadableStreamDefaultController<Uint8Array> | undefined;
  let settled = false;
  let cancellation: Promise<void> | undefined;
  const release = () => {
    if (settled) return;
    settled = true;
    signal?.removeEventListener('abort', abort);
    callerSignal?.removeEventListener('abort', abort);
    lease.release();
  };
  const cancelAndRelease = (reason: unknown): Promise<void> => {
    if (!cancellation) {
      cancellation = Promise.resolve().then(() => reader.cancel(reason)).finally(release);
    }
    return cancellation;
  };
  const abort = () => {
    if (settled || cancellation) return;
    const reason = callerSignal?.aborted ? callerSignal.reason : signal?.reason ?? new Error('INFERENCE_CANCELLED');
    output?.error(reason);
    void cancelAndRelease(reason).catch(() => {});
  };
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      output = controller;
      if (signal?.aborted || callerSignal?.aborted) abort();
      else {
        signal?.addEventListener('abort', abort, { once: true });
        callerSignal?.addEventListener('abort', abort, { once: true });
      }
    },
    async pull(controller) {
      try {
        const part = await reader.read();
        if (settled || cancellation) return;
        if (part.done) { lease.assertOwned(); release(); controller.close(); }
        else controller.enqueue(part.value);
      } catch (error) { if (!settled && !cancellation) { release(); controller.error(error); } }
    },
    async cancel(reason) {
      await cancelAndRelease(reason);
    }
  }, { highWaterMark: 0 });
  return new Response(body, { status: response.status, statusText: response.statusText, headers: response.headers });
}

/** Finish a streaming span when the consumer completes or cancels the response. */
function diagnosticStream(response: Response, finish: FinishDiagnosticSpan, signal?: AbortSignal, getUsage?: () => DiagnosticUsage): Response {
  if (!response.body) { finish('failed'); return response; }
  const reader = response.body.getReader();
  const onAbort = () => finish('cancelled');
  if (signal?.aborted) onAbort();
  else signal?.addEventListener('abort', onAbort, { once: true });
  const complete = (outcome: 'ok' | 'failed' | 'cancelled') => {
    signal?.removeEventListener('abort', onAbort);
    finish(outcome, getUsage?.());
  };
  const body = new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const chunk = await reader.read();
        if (chunk.done) { complete(signal?.aborted ? 'cancelled' : 'ok'); controller.close(); }
        else controller.enqueue(chunk.value);
      } catch (error) {
        complete(signal?.aborted ? 'cancelled' : 'failed');
        controller.error(error);
      }
    },
    async cancel(reason) {
      complete('cancelled');
      await reader.cancel(reason);
    }
  });
  return new Response(body, { status: response.status, statusText: response.statusText, headers: response.headers });
}

/** Measure first-byte latency, but only count a completed stream as successful. */
function observeFirstByte(response: Response, finish: (outcome: 'success' | 'failure' | 'ignored' | 'first-byte') => void, signal: AbortSignal): Response {
  if (!response.body) { finish('failure'); return response; }
  const reader = response.body.getReader();
  let received = false;
  const markByte = (part: ReadableStreamReadResult<Uint8Array>) => {
    if (!part.done && part.value.byteLength && !received) { received = true; finish('first-byte'); }
  };
  const complete = () => finish(signal.aborted ? 'ignored' : received ? 'success' : 'failure');
  // Start the first read immediately so consumer think time does not become
  // provider latency. At most one chunk is prefetched.
  let first: Promise<ReadableStreamReadResult<Uint8Array>> | null = reader.read().then(part => {
    markByte(part);
    if (part.done) complete();
    return part;
  }, error => { finish(signal.aborted ? 'ignored' : 'failure'); throw error; });
  // An unconsumed response may fail before the caller starts reading it.
  void first.catch(() => {});
  const body = new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const part = await (first ?? reader.read());
        first = null;
        markByte(part);
        if (part.done) { complete(); controller.close(); }
        else controller.enqueue(part.value);
      } catch (error) { finish(signal.aborted ? 'ignored' : 'failure'); controller.error(error); }
    },
    cancel(reason) { finish('ignored'); void reader.cancel(reason).catch(() => {}); }
  }, { highWaterMark: 0 });
  return new Response(body, { status: response.status, statusText: response.statusText, headers: response.headers });
}

function validateSpecialistModelRoutes(value: unknown): Partial<Record<SpecialistRole, SpecialistModelRoute>> {
  if (value === undefined) return {};
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('INVALID_SPECIALIST_MODEL_ROUTES');
  const roles = new Set<string>(SPECIALIST_ROLE_VALUES);
  const input = value as Record<string, unknown>;
  if (Object.keys(input).length > SPECIALIST_ROLE_VALUES.length) throw new Error('INVALID_SPECIALIST_MODEL_ROUTES');
  const result: Partial<Record<SpecialistRole, SpecialistModelRoute>> = {};
  for (const [role, rawRoute] of Object.entries(input)) {
    if (!roles.has(role) || !rawRoute || typeof rawRoute !== 'object' || Array.isArray(rawRoute)) {
      throw new Error('INVALID_SPECIALIST_MODEL_ROUTES');
    }
    const route = rawRoute as Record<string, unknown>;
    const keys = Object.keys(route);
    if (keys.some(key => key !== 'providerId' && key !== 'model') || !keys.length ||
        (route.providerId === undefined && route.model === undefined)) throw new Error('INVALID_SPECIALIST_MODEL_ROUTES');
    const validIdentifier = (value: unknown, maxLength: number): value is string => typeof value === 'string' &&
      value.length > 0 && value.length <= maxLength && value.trim() === value && !/[\u0000-\u001f\u007f]/.test(value);
    if ((route.providerId !== undefined && !validIdentifier(route.providerId, 128)) ||
        (route.model !== undefined && !validIdentifier(route.model, MAX_MODEL_ID_LENGTH))) {
      throw new Error('INVALID_SPECIALIST_MODEL_ROUTES');
    }
    result[role as SpecialistRole] = {
      ...(route.providerId === undefined ? {} : { providerId: route.providerId as string }),
      ...(route.model === undefined ? {} : { model: route.model as string })
    };
  }
  return result;
}

/** Reads non-secret, exact model preferences. Malformed configuration fails startup instead of silently changing routing. */
export function specialistModelRoutesFromEnvironment(raw: string | undefined): Partial<Record<SpecialistRole, SpecialistModelRoute>> {
  if (raw === undefined || raw === '') return {};
  if (Buffer.byteLength(raw, 'utf8') > 16_384) throw new Error('INVALID_SPECIALIST_MODEL_ROUTES');
  let parsed: unknown;
  try { parsed = JSON.parse(raw); }
  catch { throw new Error('INVALID_SPECIALIST_MODEL_ROUTES'); }
  return validateSpecialistModelRoutes(parsed);
}

function satisfiesCapabilities(model: Model, requirement: CapabilityRequirement): boolean {
  const required = Array.isArray(requirement) ? requirement : [requirement];
  // Legacy catalogs may omit capabilities. Text chat remains compatible, while
  // operations that change the request protocol require affirmative evidence.
  if (!model.capabilities) return required.every(capability => capability === 'chat');
  return required.every(capability => model.capabilities!.includes(capability));
}

function capabilityMatchScore(model: Model, requirement: CapabilityRequirement): number {
  return model.capabilities && satisfiesCapabilities(model, requirement) ? (model.routingCapabilityEvidence ? -1 : 0) : 1;
}

export class ProviderAttemptLimitError extends Error {
  constructor() {
    super('TASK_PLAN_MODEL_CALL_BUDGET');
    this.name = 'ProviderAttemptLimitError';
  }
}

function boundedNumber(value: number | undefined, fallback: number, min: number, max: number): number {
  return Number.isFinite(value) ? Math.min(max, Math.max(min, Math.floor(value!))) : fallback;
}

function combinedSignal(signal: AbortSignal | undefined, timeoutMs: number): AbortSignal {
  const timeout = AbortSignal.timeout(timeoutMs);
  return signal ? AbortSignal.any([signal, timeout]) : timeout;
}

function abortable<T>(operation: Promise<T>, signal: AbortSignal): Promise<T> {
  signal.throwIfAborted();
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => { signal.removeEventListener('abort', onAbort); reject(signal.reason); };
    signal.addEventListener('abort', onAbort, { once: true });
    operation.then(value => { signal.removeEventListener('abort', onAbort); resolve(value); },
      error => { signal.removeEventListener('abort', onAbort); reject(error); });
  });
}

/** Bound even non-cooperative transports and discard responses arriving after cancellation. */
function fetchWithDeadline(fetcher: typeof fetch, input: string | URL, init: RequestInit, signal: AbortSignal): Promise<Response> {
  signal.throwIfAborted();
  const operation = fetcher(input, init).then(response => {
    if (signal.aborted) {
      void response.body?.cancel(signal.reason).catch(() => {});
      signal.throwIfAborted();
    }
    return response;
  });
  return abortable(operation, signal);
}

async function boundedJson(response: Response, signal: AbortSignal, maxBytes = 2_000_000): Promise<unknown> {
  if (!response.body) throw new Error('PROVIDER_EMPTY_BODY');
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  try {
    while (true) {
      const { done, value } = await abortable(reader.read(), signal);
      if (done) break;
      bytes += value.byteLength;
      if (bytes > maxBytes) throw new Error('PROVIDER_RESPONSE_TOO_LARGE');
      chunks.push(value);
    }
    try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); }
    catch { throw new Error('PROVIDER_INVALID_JSON'); }
  } finally { void reader.cancel().catch(() => {}); }
}

async function boundedStream(response: Response, signal: AbortSignal): Promise<Response> {
  if (!response.body) throw new Error('PROVIDER_NOT_STREAMING');
  const reader = response.body.getReader();
  let bytes = 0;
  let first: Uint8Array;
  try {
    const initial = await abortable(reader.read(), signal);
    if (initial.done || !initial.value) throw new Error('PROVIDER_STREAM_EMPTY');
    first = initial.value;
    bytes = first.byteLength;
    if (bytes > 16_000_000) throw new Error('PROVIDER_STREAM_TOO_LARGE');
  } catch (error) {
    void reader.cancel().catch(() => {});
    throw error;
  }
  let firstPending = true;
  let outputController: ReadableStreamDefaultController<Uint8Array> | undefined;
  let closed = false;
  let cancellation: Promise<void> | undefined;
  const cancelReader = (reason?: unknown): Promise<void> => {
    cancellation ??= reader.cancel(reason);
    return cancellation;
  };
  const onAbort = () => {
    if (!outputController || closed) return;
    closed = true;
    signal.removeEventListener('abort', onAbort);
    // Keep cancellation observable by the outer admission lease until the
    // provider has settled. The outer stream reports the abort immediately.
    void cancelReader(signal.reason).catch(() => {}).then(() => {
      try { outputController?.error(signal.reason); } catch { /* Already cancelled. */ }
    });
  };
  return new Response(new ReadableStream<Uint8Array>({
    start(controller) {
      outputController = controller;
      if (signal.aborted) onAbort();
      else signal.addEventListener('abort', onAbort, { once: true });
    },
    async pull(controller) {
      try {
        if (firstPending) {
          firstPending = false;
          controller.enqueue(first);
          return;
        }
        const { done, value } = await abortable(reader.read(), signal);
        if (done) {
          closed = true;
          signal.removeEventListener('abort', onAbort);
          controller.close();
          return;
        }
        bytes += value.byteLength;
        if (bytes > 16_000_000) throw new Error('PROVIDER_STREAM_TOO_LARGE');
        controller.enqueue(value);
      } catch (error) {
        if (closed) return;
        closed = true;
        signal.removeEventListener('abort', onAbort);
        await cancelReader().catch(() => {});
        controller.error(error);
      }
    },
    cancel(reason) {
      closed = true;
      signal.removeEventListener('abort', onAbort);
      return cancelReader(reason);
    }
  }), { status: response.status, headers: response.headers });
}

function retryAfterMs(response: Response): number | undefined {
  const value = response.headers.get('retry-after');
  if (!value || value.length > 128) return undefined;
  // Retry-After accepts an integer number of seconds or an HTTP date. Bound
  // the hint so an untrusted provider cannot retain an unbounded deadline.
  const delay = /^\d+$/u.test(value) ? Number(value) * 1000 : Date.parse(value) - Date.now();
  return Number.isNaN(delay) ? undefined : Math.min(86_400_000, Math.max(0, delay));
}

const MAX_INLINE_RETRY_DELAY_MS = 1000;

type ProviderResponse = { response: Response; signal: AbortSignal };

function isRetryableTransportError(error: unknown): boolean {
  return error instanceof TypeError;
}

function safeProviderError(error: unknown, structuredOutput = false): Error {
  if (error && typeof error === 'object' && 'status' in error && typeof error.status === 'number') {
    const status = error.status;
    if (structuredOutput && [400, 404, 415, 422].includes(status)) return new Error('STRUCTURED_OUTPUT_UNSUPPORTED');
    return new Error(`PROVIDER_HTTP_${status}`);
  }
  return new Error('PROVIDER_FAILED');
}

function routeDeadline(requestTimeoutMs: number, retryDelayMs: number, routeCount: number): { totalMs: number; routeMs: number } {
  const count = Math.max(1, routeCount);
  const attempts = count * 2;
  const retryWindowMs = Math.max(retryDelayMs, 1000);
  const totalMs = Math.min(300_000, requestTimeoutMs * attempts + retryWindowMs * count);
  return { totalMs, routeMs: Math.min(requestTimeoutMs, Math.floor(totalMs / attempts)) };
}

function wait(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) { signal?.throwIfAborted(); return Promise.resolve(); }
  return new Promise((resolve, reject) => {
    if (signal?.aborted) { reject(signal.reason); return; }
    const timer = setTimeout(() => { signal?.removeEventListener('abort', abort); resolve(); }, ms);
    const abort = () => { clearTimeout(timer); signal?.removeEventListener('abort', abort); reject(signal?.reason); };
    signal?.addEventListener('abort', abort, { once: true });
  });
}

function endpoint(config: ProviderConfig, path: string): string {
  const url = new URL(config.baseUrl);
  if (url.protocol !== 'https:' && !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) {
    throw new Error('Non-loopback provider URLs require HTTPS');
  }
  if (url.username || url.password || url.search || url.hash) throw new Error('Provider URL must not contain credentials or parameters');
  const base = url.pathname.replace(/\/$/, '');
  url.pathname = `${base}/${path}`;
  return url.toString();
}

export class ModelRegistry {
  private readonly configs: ProviderConfig[];
  private readonly fetcher: typeof fetch;
  private readonly probeTimeoutMs: number;
  private readonly requestTimeoutMs: number;
  private readonly retryDelayMs: number;
  private readonly maxRoutes: number;
  private readonly specialistModelRoutes: Partial<Record<SpecialistRole, SpecialistModelRoute>>;
  private readonly openAIResponses: OpenAIResponsesAdapter;
  private readonly ollamaVision: OllamaVisionAdapter;
  private readonly diagnostics?: LocalDiagnostics;
  private readonly circuitBreaker: ProviderCircuitBreaker;
  private readonly admission: InferenceAdmission;
  private readonly catalogHistory?: ModelCatalogHistory;
  private readonly localCoordinator?: LocalInferenceCoordinator;
  private readonly ownsCoordinator: boolean = false;
  private readonly cache = new Map<string, { checkedAt: number; probe: Probe }>();
  private readonly rateLimitUntil = new Map<string, number>();
  private readonly catalogRateLimitUntil = new Map<string, number>();
  private readonly ollamaCapabilityCache = new Map<string, { checkedAt: number; capabilities?: ModelCapability[]; remote: boolean }>();
  private readonly observedRouting = new ObservedModelRouting();
  private readonly qualityRouting = new QualityModelRouting();
  private hasQualityReports = false;

  /** Supply reports only from an operator-controlled source. No file paths are read. */
  setLocalAgentQualityReports(reports: readonly unknown[]): void {
    this.qualityRouting.replace(reports);
    this.hasQualityReports = reports.length > 0;
  }
  private readonly capabilityProbeScope = new AsyncLocalStorage<{ providerId: string; modelId: string }>();
  private requireOllamaIdentity = false;
  private readonly capabilityEvidence = new Map<string, { checkedAt: number; report: ModelCapabilityReport; binding?: string }>();
  private capabilityHistory?: (providerId: string, modelId: string, privacy: Privacy, binding: string) => unknown;
  private hasCapabilityHistory?: () => boolean;

  /** Bind reusable probe evidence to the configured endpoint and credentials. */
  capabilityBinding(providerId: string, model?: Model): string | undefined {
    const config = this.configs.find(item => item.id === providerId);
    if (!config) return undefined;
    if (isOllamaProvider(config) && !model?.localModelDigest) return undefined;
    const identity = [config.kind, config.baseUrl, config.protocol ?? null,
      config.apiKey ?? null, config.ollamaOptions ?? null, config.modelCapabilities ?? null];
    if (model?.localModelDigest) identity.push(model.localModelDigest);
    return createHash('sha256').update(JSON.stringify(identity)).digest('hex');
  }

  /** Resolve the current identity before reading or saving reusable probe evidence. */
  async resolveCapabilityBinding(providerId: string, modelId: string, signal: AbortSignal): Promise<string | undefined> {
    const config = this.configs.find(item => item.id === providerId);
    if (!config) return undefined;
    if (!isOllamaProvider(config)) return this.capabilityBinding(providerId);
    this.requireOllamaIdentity = true;
    const catalog = (await this.discoverProviders([config], true, signal)).find(item => item.providerId === providerId);
    return this.capabilityBinding(providerId, catalog?.models.find(item => item.id === modelId));
  }

  setCapabilityHistory(lookup: (providerId: string, modelId: string, privacy: Privacy, binding: string) => unknown, hasRecords?: () => boolean): void {
    this.capabilityHistory = lookup;
    this.hasCapabilityHistory = hasRecords;
  }

  /** Apply recent explicit native protocol checks to automatic routing only. */
  private withCapabilityEvidence(model: Model, privacy: Privacy, operation = 'chat'): Model {
    const key = JSON.stringify([privacy, model.providerId, model.id]);
    let evidence = this.capabilityEvidence.get(key);
    const currentBinding = this.capabilityBinding(model.providerId, model);
    if (!currentBinding || (evidence && evidence.binding !== currentBinding)) {
      this.capabilityEvidence.delete(key);
      evidence = undefined;
    }
    if (!evidence) {
      const report = currentBinding && this.capabilityHistory ? recentCapabilityReport(this.capabilityHistory(model.providerId, model.id, privacy, currentBinding)) : null;
      if (!report) return model;
      evidence = { checkedAt: Date.parse(report.checkedAt), report, binding: currentBinding };
    }
    if (Date.now() - evidence.checkedAt > 15 * 60_000) { this.capabilityEvidence.delete(key); return model; }
    const capabilities = new Set<ModelCapability>(model.capabilities ?? ['chat']);
    for (const capability of ['chat', 'structured-output', 'tools'] as const) {
      const outcome = evidence.report.checks[capability].outcome;
      if (outcome === 'passed') capabilities.add(capability);
      if (outcome === 'invalid-result') capabilities.delete(capability);
    }
    if (operation === 'stream' && evidence.report.checks.stream.outcome === 'invalid-result') capabilities.delete('chat');
    return { ...model, capabilities: [...capabilities], routingCapabilityEvidence: {
      source: 'explicit-native-probe', checkedAt: evidence.report.checkedAt } };
  }

  /** Explicit operator diagnostics may test protocols the catalog does not advertise.
   * The temporary permission is confined to this async operation and exact route. */
  async verifyCapabilities(privacy: Privacy, providerId: string, modelId: string, signal: AbortSignal): Promise<ModelCapabilityReport> {
    const config = this.configs.find(item => item.id === providerId && (privacy !== 'local-only' || isLoopbackLocalProvider(item)));
    if (!config) throw new Error('MODEL_UNAVAILABLE_OR_FORBIDDEN');
    if (isOllamaProvider(config)) this.requireOllamaIdentity = true;
    const catalogs = await this.discoverProviders([config], false, signal);
    const catalog = catalogs.find(item => item.providerId === providerId && item.status === 'available');
    const model = catalog?.models.find(item => item.id === modelId);
    if (!model) throw new Error('MODEL_UNAVAILABLE_OR_FORBIDDEN');
    const report = await this.capabilityProbeScope.run({ providerId, modelId }, () => inspectModelCapabilities({
      chat: (messages, format) => this.chat(privacy, messages, modelId, providerId, signal, format),
      stream: messages => this.streamChat(privacy, messages, modelId, signal, providerId),
      tools: (messages, tools) => this.chatWithTools(privacy, messages, tools, modelId, providerId, signal)
    }, signal));
    signal.throwIfAborted();
    const key = JSON.stringify([privacy, providerId, modelId]);
    this.capabilityEvidence.delete(key);
    this.capabilityEvidence.set(key, { checkedAt: Date.now(), report, binding: this.capabilityBinding(providerId, model) });
    if (this.capabilityEvidence.size > 256) this.capabilityEvidence.delete(this.capabilityEvidence.keys().next().value!);
    return report;
  }

  routingObservations(privacy: Privacy) {
    const providers = this.configs.filter(config => privacy !== 'local-only' || isLoopbackLocalProvider(config));
    return this.observedRouting.summaries(new Set(providers.map(config => config.id)));
  }

  /** Queue counts only. No prompts, model names, provider URLs or identities. */
  admissionStatus() { return this.admission.snapshot(); }

  constructor(configs: ProviderConfig[], fetcher: typeof fetch = fetch, options: ModelRegistryOptions = {}) {
    if (new Set(configs.map(config => config.id)).size !== configs.length) throw new Error('Duplicate provider ID');
    configs.forEach(config => {
      endpoint(config, 'models');
      if (config.ollamaOptions) {
        if (config.kind !== 'local' || config.protocol || config.apiKey) throw new Error('INVALID_OLLAMA_PROVIDER');
        ollamaGenerationEndpoint(config.baseUrl);
        validateOllamaOptions(config.ollamaOptions);
      }
    });
    this.configs = configs;
    this.fetcher = fetcher;
    this.diagnostics = options.diagnostics;
    this.catalogHistory = options.catalogHistory;
    this.circuitBreaker = options.circuitBreaker ?? new ProviderCircuitBreaker();
    this.admission = options.admission ?? new InferenceAdmission();
    this.localCoordinator = options.localCoordinator;
    if (!this.localCoordinator && process.env.ECHA_LOCAL_INFERENCE_COORDINATOR_DB !== undefined) {
      const databasePath = process.env.ECHA_LOCAL_INFERENCE_COORDINATOR_DB;
      if (!isAbsolute(databasePath)) throw new Error('INVALID_LOCAL_COORDINATOR_OPTIONS');
      configs.filter(config => config.kind === 'local').forEach(config => localInferenceResource(config.baseUrl));
      this.localCoordinator = new LocalInferenceCoordinator({ databasePath });
      this.ownsCoordinator = true;
    }
    if (this.localCoordinator) configs.filter(config => config.kind === 'local').forEach(config => localInferenceResource(config.baseUrl));
    this.openAIResponses = new OpenAIResponsesAdapter(fetcher);
    this.probeTimeoutMs = boundedNumber(options.probeTimeoutMs, 3000, 100, 30_000);
    this.requestTimeoutMs = boundedNumber(options.requestTimeoutMs, 120_000, 100, 300_000);
    this.ollamaVision = new OllamaVisionAdapter(fetcher, this.probeTimeoutMs, this.requestTimeoutMs);
    this.retryDelayMs = boundedNumber(options.retryDelayMs, 100, 0, 1000);
    this.maxRoutes = boundedNumber(options.maxRoutes, 3, 1, 5);
    this.specialistModelRoutes = validateSpecialistModelRoutes(options.specialistModelRoutes);
  }

  /** Close only resources owned by this registry. Call after cancelling and settling requests. */
  dispose(): void {
    if (this.ownsCoordinator) this.localCoordinator?.close();
  }

  private async acquireInference(privacy: Privacy, config: ProviderConfig, signal: AbortSignal): Promise<RegistryInferenceLease> {
    const admission = await this.admission.acquire({ privacy, kind: config.kind, signal });
    try {
      if (!this.localCoordinator || config.kind !== 'local') return { ...admission, signal, assertOwned: () => signal.throwIfAborted() };
      const coordinated = await this.localCoordinator.acquire(localInferenceResource(config.baseUrl), signal);
      const combined = AbortSignal.any([signal, coordinated.signal]);
      let released = false;
      return { signal: combined, assertOwned: () => { combined.throwIfAborted(); coordinated.assertOwned(); }, release: () => {
        if (released) return;
        released = true; coordinated.release(); admission.release();
      } };
    } catch (error) { admission.release(); throw error; }
  }

  /** Run a task's nested inference requests at the supplied scheduling priority. */
  withInferencePriority<T>(priority: InferencePriority, operation: () => T): T {
    return this.admission.withPriority(priority, operation);
  }

  async probe(config: ProviderConfig, signal?: AbortSignal): Promise<Probe> {
    const finish = this.diagnostics?.isEnabled() ? this.diagnostics.startSpan('provider.discover') : undefined;
    try {
      const probe = await this.probeInternal(config, signal);
      signal?.throwIfAborted();
      if (this.catalogHistory) probe.health = this.catalogHistory.record(config, probe, Date.now());
      finish?.(probe.status === 'available' ? 'ok' : probe.status === 'auth-required' ? 'blocked' : 'failed');
      return probe;
    } catch (error) {
      finish?.(signal?.aborted ? 'cancelled' : 'failed');
      throw error;
    }
  }

  /** Ollama's live /api/show supplies capabilities absent from its OpenAI-compatible catalog.
   * Only configured Ollama providers on literal loopback are queried. Operator declarations
   * and explicit catalog metadata take precedence. Show cannot establish JSON-schema or
   * reasoning-effort levels, so those are never inferred here.
   */
  private async discoverOllamaCapabilities(config: ProviderConfig, models: Model[], signal?: AbortSignal): Promise<Model[]> {
    if (!isOllamaProvider(config)) return models;
    if (!/^http:\/\/(?:127\.0\.0\.1|\[::1\])(?::[0-9]{1,5})?(?:\/v1)?\/?$/u.test(config.baseUrl)) return [];
    let origin: string;
    try { origin = new URL(config.baseUrl).origin; } catch { return []; }
    // Ollama can proxy cloud models through its loopback API. Verify locality even
    // for operator-declared capabilities, and discard unverified catalog entries.
    // Prioritize explicitly declared entries so a large catalog cannot crowd out
    // the operator's selected models. Remaining entries are verified in catalog order.
    const candidates = models.filter(model => !/(?:^|[:-])cloud$/iu.test(model.id))
      .sort((a, b) => Number(b.capabilitySource === 'operator-declared') - Number(a.capabilitySource === 'operator-declared')).slice(0, 32);
    const local = new Set<Model>();
    const operation = combinedSignal(signal, this.probeTimeoutMs);
    // Tags can be reassigned. Bind diagnostic evidence to the installed manifest
    // digest and invalidate cached show metadata when that digest changes.
    const digests = new Map<string, string>();
    if (this.requireOllamaIdentity || this.hasQualityReports || (this.capabilityHistory && (this.hasCapabilityHistory?.() ?? true))) try {
      const response = await abortable(this.fetcher(`${origin}/api/tags`, { signal: operation, redirect: 'error' }), operation);
      if (response.ok) {
        const body = await boundedJson(response, operation, MAX_MODEL_CATALOG_BYTES);
        if (isJsonObject(body) && Array.isArray(body.models) && body.models.length <= MAX_PROVIDER_MODELS) {
          const duplicates = new Set<string>();
          for (const entry of body.models) {
            if (!isJsonObject(entry) || typeof entry.name !== 'string' || entry.name.length > MAX_MODEL_ID_LENGTH ||
                typeof entry.digest !== 'string' || !/^[a-f0-9]{64}$/iu.test(entry.digest)) continue;
            if (digests.has(entry.name)) duplicates.add(entry.name);
            else digests.set(entry.name, entry.digest.toLowerCase());
          }
          for (const name of duplicates) digests.delete(name);
        }
      } else void response.body?.cancel().catch(() => {});
    } catch { signal?.throwIfAborted(); }
    for (let index = 0; index < candidates.length; index += 8) {
      signal?.throwIfAborted();
      if (operation.aborted) break;
      await Promise.all(candidates.slice(index, index + 8).map(async model => {
        const digest = digests.get(model.id) ?? digests.get(`${model.id}:latest`);
        if (digest) model.localModelDigest = digest;
        const key = JSON.stringify([origin, model.id, digest ?? null]);
        const cached = this.ollamaCapabilityCache.get(key);
        if (cached && Date.now() - cached.checkedAt < 30_000) {
          if (!cached.remote) {
            local.add(model);
            if (model.capabilities === undefined && cached.capabilities) {
              model.capabilities = [...cached.capabilities]; model.capabilitySource = 'provider-reported';
            }
          }
          return;
        }
        try {
          const response = await abortable(this.fetcher(`${origin}/api/show`, { method: 'POST',
            headers: { 'content-type': 'application/json' }, body: JSON.stringify({ model: model.id }),
            signal: operation, redirect: 'error' }), operation);
          if (!response.ok) { void response.body?.cancel().catch(() => {}); return; }
          const body = await boundedJson(response, operation, 256_000);
          if (!isJsonObject(body)) return;
          const remote = Boolean(body.remote_host || body.remote_model);
          const values = new Set(Array.isArray(body.capabilities) ? body.capabilities.filter((value): value is string => typeof value === 'string') : []);
          const capabilities: ModelCapability[] = [];
          if (values.has('completion')) capabilities.push('chat');
          if (values.has('tools')) capabilities.push('tools');
          if (values.has('vision')) capabilities.push('vision');
          if (values.has('embedding')) capabilities.push('embedding');
          if (values.has('audio')) capabilities.push('audio');
          if (this.ollamaCapabilityCache.size >= 256) this.ollamaCapabilityCache.delete(this.ollamaCapabilityCache.keys().next().value!);
          const known = Array.isArray(body.capabilities) ? capabilities : undefined;
          this.ollamaCapabilityCache.set(key, { checkedAt: Date.now(), capabilities: known, remote });
          if (!remote) {
            local.add(model);
            if (model.capabilities === undefined && known) {
              model.capabilities = [...known]; model.capabilitySource = 'provider-reported';
            }
          }
        } catch { signal?.throwIfAborted(); }
      }));
    }
    signal?.throwIfAborted();
    return models.filter(model => local.has(model));
  }

  private async probeInternal(config: ProviderConfig, signal?: AbortSignal): Promise<Probe> {
    const retryAt = this.catalogRateLimitUntil.get(config.id);
    if (retryAt !== undefined && retryAt > Date.now()) return { providerId: config.id, status: 'unavailable', models: [] };
    if (retryAt !== undefined) this.catalogRateLimitUntil.delete(config.id);
    if (config.kind === 'cloud-gateway' && !config.apiKey) {
      return { providerId: config.id, status: 'auth-required', models: [] };
    }
    for (let attempt = 0; attempt < 2; attempt++) {
      signal?.throwIfAborted();
      const probeSignal = combinedSignal(signal, boundedNumber(config.catalogProbeTimeoutMs, this.probeTimeoutMs, 100, 30_000));
      let response: Response;
      try {
        response = await fetchWithDeadline(this.fetcher, endpoint(config, 'models'), {
          headers: config.apiKey ? { authorization: `Bearer ${config.apiKey}` } : {},
          signal: probeSignal, redirect: 'error'
        }, probeSignal);
      } catch (error) {
        signal?.throwIfAborted();
        if (attempt === 0 && error instanceof TypeError) { await wait(this.retryDelayMs, signal).catch(() => signal?.throwIfAborted()); continue; }
        return { providerId: config.id, status: 'unavailable', models: [] };
      }
      if (response.status === 401 || response.status === 403) {
        void response.body?.cancel().catch(() => {});
        return { providerId: config.id, status: 'auth-required', models: [] };
      }
      const delay = response.status === 429 ? (retryAfterMs(response) ?? this.retryDelayMs) : undefined;
      if (response.status === 429 && delay !== undefined && delay > MAX_INLINE_RETRY_DELAY_MS) {
        this.catalogRateLimitUntil.set(config.id, Math.max(this.catalogRateLimitUntil.get(config.id) ?? 0, Date.now() + delay));
        void response.body?.cancel().catch(() => {});
        return { providerId: config.id, status: 'unavailable', models: [] };
      }
      if (attempt === 0 && (response.status === 429 || response.status >= 500)) {
        void response.body?.cancel().catch(() => {});
        await wait(delay ?? this.retryDelayMs, signal);
        continue;
      }
      // A second rate-limit response can carry a fresh short retry window.
      // Preserve it across discovery calls, including concurrent probes.
      if (response.status === 429 && delay !== undefined && delay > 0) {
        this.catalogRateLimitUntil.set(config.id, Math.max(this.catalogRateLimitUntil.get(config.id) ?? 0, Date.now() + delay));
      }
      if (!response.ok) {
        void response.body?.cancel().catch(() => {});
        return { providerId: config.id, status: 'unavailable', models: [] };
      }
      try {
        const body: unknown = await boundedJson(response, probeSignal, MAX_MODEL_CATALOG_BYTES);
        if (!body || typeof body !== 'object' || !('data' in body) || !Array.isArray(body.data) || body.data.length > MAX_PROVIDER_MODELS) {
          return { providerId: config.id, status: 'unavailable', models: [] };
        }
        // A repeated ID cannot identify a unique route or capability record.
        // Discard every occurrence, even if one copy claims greater capability.
        const seenIds = new Set<string>(), duplicateIds = new Set<string>();
        for (const item of body.data as unknown[]) {
          if (!item || typeof item !== 'object' || !('id' in item) || typeof item.id !== 'string' ||
              !item.id.length || item.id.length > MAX_MODEL_ID_LENGTH) continue;
          if (seenIds.has(item.id)) duplicateIds.add(item.id);
          else seenIds.add(item.id);
        }
        const models = body.data.flatMap((item: unknown) => {
          if (!item || typeof item !== 'object' || !('id' in item) || typeof item.id !== 'string' || item.id.length === 0 || item.id.length > MAX_MODEL_ID_LENGTH) return [];
          if (duplicateIds.has(item.id)) return [];
          if (config.kind === 'local' && (['ollama', 'ollama-custom'].includes(config.id) || config.ollamaOptions) &&
              (('remote_host' in item && item.remote_host) || ('remote_model' in item && item.remote_model))) return [];
          const raw = 'capabilities' in item && Array.isArray(item.capabilities) ? item.capabilities : undefined;
          const providerCapabilities = raw?.filter((value): value is ModelCapability =>
            typeof value === 'string' && ['chat', 'tools', 'vision', 'audio', 'embedding', 'structured-output', 'reasoning-effort'].includes(value));
          const declaration = config.modelCapabilities && Object.hasOwn(config.modelCapabilities, item.id)
            ? config.modelCapabilities[item.id] : undefined;
          const capabilities = config.protocol === 'openai-responses'
            ? declaration?.capabilities.filter(capability => OPENAI_RESPONSES_CAPABILITIES.has(capability)) ?? []
            : declaration?.capabilities ?? providerCapabilities;
          const capabilitySource: CapabilitySource = declaration ? 'operator-declared' :
            config.protocol !== 'openai-responses' && providerCapabilities !== undefined ? 'provider-reported' : 'unknown';
          const rawEfforts = 'reasoningEfforts' in item && Array.isArray(item.reasoningEfforts) ? item.reasoningEfforts : undefined;
          const reasoningEfforts = capabilities?.includes('reasoning-effort')
            ? declaration?.reasoningEfforts ?? rawEfforts?.filter((value): value is ReasoningEffort =>
              typeof value === 'string' && REASONING_EFFORTS.includes(value as ReasoningEffort))
            : undefined;
          return [{ id: item.id, providerId: config.id, kind: config.kind,
            capabilitySource, ...(capabilities ? { capabilities } : {}), ...(reasoningEfforts ? { reasoningEfforts } : {}),
            ...(declaration?.structuredToolFallback === true ? { structuredToolFallback: true } : {}) }];
        });
        const verifiedModels = await this.discoverOllamaCapabilities(config, models, signal);
        return { providerId: config.id, status: 'available', models: verifiedModels };
      } catch {
        signal?.throwIfAborted();
        return { providerId: config.id, status: 'unavailable', models: [] };
      }
    }
    return { providerId: config.id, status: 'unavailable', models: [] };
  }

  async discover(force = false, signal?: AbortSignal): Promise<Probe[]> {
    return this.discoverProviders(this.configs, force, signal);
  }

  private async discoverProviders(configs: ProviderConfig[], force: boolean, signal?: AbortSignal): Promise<Probe[]> {
    signal?.throwIfAborted();
    return Promise.all(configs.map(async config => {
      const cached = this.cache.get(config.id);
      // A mutable Ollama tag may be reassigned during the catalog cache window.
      // Refresh identity before reusing diagnostic evidence for automatic routing.
      const needsIdentity = isOllamaProvider(config) && (this.requireOllamaIdentity || this.hasQualityReports ||
        !!this.capabilityHistory && (this.hasCapabilityHistory?.() ?? true));
      if (!force && !needsIdentity && cached && Date.now() - cached.checkedAt < 30_000) return cached.probe;
      const probe = await this.probe(config, signal);
      signal?.throwIfAborted();
      this.cache.set(config.id, { checkedAt: Date.now(), probe });
      return probe;
    }));
  }

  async discoverForPrivacy(privacy: Privacy, force = false, signal?: AbortSignal): Promise<Probe[]> {
    // Local-only work must not contact cloud gateways even for model discovery.
    const configs = privacy === 'local-only' ? this.configs.filter(isLoopbackLocalProvider) : this.configs;
    return this.discoverProviders(configs, force, signal);
  }

  async hasAvailableLocalModel(capability: ModelCapability, signal?: AbortSignal): Promise<boolean> {
    // A local-only capability check must not contact cloud gateways just to discover their catalogs.
    const probes = await Promise.all(this.configs.filter(isLoopbackLocalProvider)
      .map(config => this.probe(config, signal)));
    return probes.some(probe => probe.status === 'available' && probe.models.some(model =>
      model.kind === 'local' && model.capabilities?.includes(capability)));
  }

  /** Advertises only models whose live Ollama /api/show response explicitly includes vision. */
  async discoverLocalVisionModels(force = false, signal?: AbortSignal): Promise<LocalVisionModel[]> {
    const probes = await Promise.all(this.configs.filter(isLoopbackLocalProvider)
      .map(config => this.ollamaVision.discover(config, force, signal)));
    return probes.flat();
  }

  async selectLocalVisionModel(requestedModel?: string, requestedProvider?: string, signal?: AbortSignal): Promise<LocalVisionModel | undefined> {
    if (requestedProvider && !this.configs.some(config => config.id === requestedProvider && config.kind === 'local')) return undefined;
    const models = await this.discoverLocalVisionModels(false, signal);
    return models.find(model => (!requestedModel || model.id === requestedModel) &&
      (!requestedProvider || model.providerId === requestedProvider));
  }

  async chatWithVision(privacy: Privacy, messages: Array<{ role: string; content: string }>, images: readonly VisionImage[],
    requestedModel?: string, requestedProvider?: string, signal?: AbortSignal): Promise<unknown> {
    if (privacy !== 'local-only') throw new Error('VISION_REQUIRES_LOCAL_ONLY');
    const model = await this.selectLocalVisionModel(requestedModel, requestedProvider, signal);
    if (!model) throw new Error('LOCAL_VISION_UNAVAILABLE');
    const config = this.configs.find(candidate => candidate.id === model.providerId && candidate.kind === 'local');
    if (!config) throw new Error('LOCAL_VISION_UNAVAILABLE');
    signal?.throwIfAborted();
    const lease = await this.acquireInference(privacy, config, combinedSignal(signal, this.requestTimeoutMs));
    const permit = this.circuitBreaker.acquire(config.id);
    if (!permit) { lease.release(); throw new Error('PROVIDER_CIRCUIT_OPEN'); }
    const work = () => this.ollamaVision.chat(config, model, messages as Array<{ role: 'system' | 'user' | 'assistant'; content: string }>, images, lease.signal);
    try {
      const result = await (this.diagnostics ? this.diagnostics.span('model.chat', work, signal) : work());
      lease.assertOwned();
      permit.finish('success');
      return result;
    } catch (error) {
      permit.finish(lease.signal.aborted || !circuitFailure(error) ? 'ignored' : 'failure');
      throw error;
    } finally { lease.release(); }
  }

  async streamChatWithVision(privacy: Privacy, messages: Array<{ role: string; content: string }>, images: readonly VisionImage[],
    requestedModel?: string, requestedProvider?: string, signal?: AbortSignal): Promise<Response> {
    if (privacy !== 'local-only') throw new Error('VISION_REQUIRES_LOCAL_ONLY');
    const model = await this.selectLocalVisionModel(requestedModel, requestedProvider, signal);
    if (!model) throw new Error('LOCAL_VISION_UNAVAILABLE');
    const config = this.configs.find(candidate => candidate.id === model.providerId && candidate.kind === 'local');
    if (!config) throw new Error('LOCAL_VISION_UNAVAILABLE');
    signal?.throwIfAborted();
    const lease = await this.acquireInference(privacy, config, combinedSignal(signal, this.requestTimeoutMs));
    const permit = this.circuitBreaker.acquire(config.id);
    if (!permit) { lease.release(); throw new Error('PROVIDER_CIRCUIT_OPEN'); }
    const finish = this.diagnostics?.isEnabled() ? this.diagnostics.startSpan('model.stream') : undefined;
    const operationSignal = lease.signal;
    try {
      const response = await this.ollamaVision.streamChat(config, model, messages as Array<{ role: 'system' | 'user' | 'assistant'; content: string }>, images, operationSignal);
      const guarded = circuitStream(response, permit, operationSignal, signal);
      const admitted = admittedStream(guarded, lease, operationSignal, signal);
      return finish ? diagnosticStream(admitted, finish, operationSignal) : admitted;
    } catch (error) {
      lease.release();
      permit.finish(signal?.aborted || !circuitFailure(error) ? 'ignored' : 'failure');
      finish?.(signal?.aborted ? 'cancelled' : 'failed');
      throw error;
    }
  }

  async select(privacy: Privacy, requestedModel?: string, requestedProvider?: string,
    capability: CapabilityRequirement = 'chat', signal?: AbortSignal, reasoningEffort?: ReasoningEffort,
    operation = 'chat'): Promise<{ config: ProviderConfig; model: Model }> {
    const probe = this.capabilityProbeScope.getStore();
    const probes = probe ? await this.discoverProviders(this.configs.filter(config => config.id === probe.providerId &&
      (privacy !== 'local-only' || isLoopbackLocalProvider(config))), false, signal) : await this.discoverForPrivacy(privacy, false, signal);
    const eligibleModels = probes.flatMap(probe => probe.models)
      .map(model => !probe && !requestedModel && !requestedProvider ? this.withCapabilityEvidence(model, privacy, operation) : model)
      .filter(model => (privacy !== 'local-only' || model.kind === 'local') &&
        (satisfiesCapabilities(model, capability) || Boolean(probe && requestedModel === probe.modelId &&
          requestedProvider === probe.providerId && model.id === probe.modelId && model.providerId === probe.providerId &&
          (Array.isArray(capability) ? capability : [capability]).every(item => ['chat', 'tools', 'structured-output'].includes(item)))));
    const models = eligibleModels.filter(model => !reasoningEffort || model.reasoningEfforts?.includes(reasoningEffort));
    const candidates = models.filter(candidate => (!requestedModel || candidate.id === requestedModel) &&
      (!requestedProvider || candidate.providerId === requestedProvider))
      .sort((a, b) => capabilityMatchScore(a, capability) - capabilityMatchScore(b, capability));
    const model = candidates.find(candidate => candidate.capabilities && satisfiesCapabilities(candidate, capability)) ?? candidates[0];
    if (!model) {
      const requestMatches = eligibleModels.some(candidate => (!requestedModel || candidate.id === requestedModel) &&
        (!requestedProvider || candidate.providerId === requestedProvider));
      if (reasoningEffort && requestMatches) throw new Error('REASONING_EFFORT_UNAVAILABLE');
      throw new Error(requestedModel || requestedProvider ? 'MODEL_UNAVAILABLE_OR_FORBIDDEN' : 'NO_AVAILABLE_MODEL');
    }
    const config = this.configs.find(candidate => candidate.id === model.providerId);
    if (!config) throw new Error('PROVIDER_REMOVED');
    return { config, model };
  }

  private async routes(privacy: Privacy, requestedModel: string | undefined, requestedProvider: string | undefined,
    capability: CapabilityRequirement, signal?: AbortSignal, reasoningEffort?: ReasoningEffort,
    specialistRole?: SpecialistRole, projectPreference?: SpecialistModelRoute, operation = 'chat'): Promise<Array<{ config: ProviderConfig; model: Model }>> {
    const workload = routingWorkload(operation, capability, reasoningEffort);
    const preference = projectPreference ?? (specialistRole ? this.specialistModelRoutes[specialistRole] : undefined);
    const effectivePreference = requestedModel || requestedProvider ? undefined : preference;
    let initial: { config: ProviderConfig; model: Model };
    try {
      initial = await this.select(privacy, requestedModel ?? effectivePreference?.model, requestedProvider ?? effectivePreference?.providerId,
        capability, signal, reasoningEffort, operation);
    } catch (error) {
      const preferenceOnly = Boolean(preference && !requestedModel && !requestedProvider);
      const fallbackEligible = error instanceof Error && ['MODEL_UNAVAILABLE_OR_FORBIDDEN', 'NO_AVAILABLE_MODEL', 'REASONING_EFFORT_UNAVAILABLE'].includes(error.message);
      if (!preferenceOnly || !fallbackEligible) throw error;
      initial = await this.select(privacy, undefined, undefined, capability, signal, reasoningEffort, operation);
    }
    let alternatives = requestedModel || requestedProvider ? [] : (await this.discoverForPrivacy(privacy, false, signal)).flatMap(probe => probe.models)
      .map(model => this.withCapabilityEvidence(model, privacy, operation))
      .filter(model => (privacy !== 'local-only' || model.kind === 'local') &&
        satisfiesCapabilities(model, capability) && (!reasoningEffort || model.reasoningEfforts?.includes(reasoningEffort)) &&
        (model.providerId !== initial.model.providerId || model.id !== initial.model.id))
      .map(model => ({ model, config: this.configs.find(config => config.id === model.providerId) }))
      .filter((route): route is { model: Model; config: ProviderConfig } => !!route.config)
      .sort((a, b) => {
        const preferenceScore = (route: { model: Model; config: ProviderConfig }) => {
          if (!effectivePreference) return 0;
          const modelMatches = effectivePreference.model === undefined || route.model.id === effectivePreference.model;
          const providerMatches = effectivePreference.providerId === undefined || route.model.providerId === effectivePreference.providerId;
          return modelMatches && providerMatches ? 0 : providerMatches ? 1 : modelMatches ? 2 : 3;
        };
        return preferenceScore(a) - preferenceScore(b) ||
        Number(a.model.providerId === initial.model.providerId) - Number(b.model.providerId === initial.model.providerId) ||
        capabilityMatchScore(a.model, capability) - capabilityMatchScore(b.model, capability);
      });
    if (!requestedModel && !requestedProvider) {
      const identity = (route: { model: Model }) => ({ providerId: route.model.providerId, modelId: route.model.id });
      const preferenceScore = (route: { model: Model }) => {
        if (!effectivePreference) return 0;
        const modelMatches = !effectivePreference.model || route.model.id === effectivePreference.model;
        const providerMatches = !effectivePreference.providerId || route.model.providerId === effectivePreference.providerId;
        return modelMatches && providerMatches ? 0 : providerMatches ? 1 : modelMatches ? 2 : 3;
      };
      // Only reorder equally preferred, equally capable candidates. Explicit
      // preferences and affirmative capabilities retain their precedence.
      const rankPeers = (items: typeof alternatives) => {
        const groups = new Map<string, typeof alternatives>();
        for (const item of items) {
          const key = JSON.stringify([preferenceScore(item), capabilityMatchScore(item.model, capability)]);
          const group = groups.get(key) ?? []; group.push(item); groups.set(key, group);
        }
        const ranked = new Map([...groups].map(([key, group]) => {
          const observed = this.observedRouting.rank(group, workload, identity);
          // Agent evaluations measure tool-using tasks only. Never apply their
          // scores to chat, vision, embedding, or a different provider protocol.
          const ranked = operation === 'tools' && capability === 'tools' && this.hasQualityReports
            ? this.qualityRouting.rank(observed, route => {
              let origin: string | undefined;
              if (isOllamaProvider(route.config)) {
                try { origin = new URL(route.config.baseUrl).origin; } catch { /* No matching evidence. */ }
              }
              return { model: route.model, origin };
            }) : observed;
          return [key, ranked] as const;
        }));
        return items.map(item => ranked.get(JSON.stringify([preferenceScore(item), capabilityMatchScore(item.model, capability)]))!.shift()!);
      };
      const ordered = rankPeers([initial, ...alternatives]);
      initial = ordered[0]!;
      alternatives = ordered.slice(1);
    }
    return [initial, ...alternatives].slice(0, this.maxRoutes);
  }

  private async request(config: ProviderConfig, payload: Record<string, unknown>, signal: AbortSignal,
    timeoutMs: number, beforeAttempt?: () => boolean): Promise<ProviderResponse> {
    for (let attempt = 0; attempt < 2; attempt++) {
      signal?.throwIfAborted();
      const retryAt = this.rateLimitUntil.get(config.id);
      if (retryAt !== undefined && retryAt > Date.now()) {
        return { response: new Response(null, { status: 429 }), signal };
      }
      if (retryAt !== undefined) this.rateLimitUntil.delete(config.id);
      if (beforeAttempt && !beforeAttempt()) throw new ProviderAttemptLimitError();
      const attemptSignal = combinedSignal(signal, timeoutMs);
      try {
        if (config.kind === 'local' && (['ollama', 'ollama-custom'].includes(config.id) || config.ollamaOptions)) {
          const model = payload.model;
          if (typeof model !== 'string' || /(?:^|[:-])cloud$/iu.test(model) ||
              !/^http:\/\/(?:127\.0\.0\.1|\[::1\])(?::[0-9]{1,5})?(?:\/v1)?\/?$/u.test(config.baseUrl)) throw new Error('OLLAMA_REMOTE_MODEL_DENIED');
          const url = new URL('/api/show', config.baseUrl);
          const response = await abortable(this.fetcher(url, { method: 'POST', headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ model }), signal: attemptSignal, redirect: 'error' }), attemptSignal);
          if (!response.ok) { void response.body?.cancel().catch(() => {}); throw new Error('OLLAMA_REMOTE_MODEL_DENIED'); }
          const show = await boundedJson(response, attemptSignal, 256_000);
          if (!isJsonObject(show) || show.remote_host || show.remote_model) throw new Error('OLLAMA_REMOTE_MODEL_DENIED');
        }
        const options = config.ollamaOptions;
        const compatiblePayload = !options && config.kind === 'local' && ['ollama', 'ollama-custom'].includes(config.id) &&
          Array.isArray(payload.tools) && Array.isArray(payload.messages)
          ? { ...payload, messages: ollamaToolTranscript(payload.messages as Array<{ role: string; content: string }>) } : payload;
        const send = (cpu = false) => fetchWithDeadline(this.fetcher, options ? ollamaGenerationEndpoint(config.baseUrl) : endpoint(config, 'chat/completions'), {
          method: 'POST', headers: { 'content-type': 'application/json', ...(config.apiKey ? { authorization: `Bearer ${config.apiKey}` } : {}) },
          body: JSON.stringify(options ? nativeOllamaPayload(budgetOllamaContext(payload, options), options, cpu) : compatiblePayload), signal: attemptSignal, redirect: 'error'
        }, attemptSignal);
        let response = await send();
        if (options && !response.ok && [500, 503].includes(response.status) && options.cpuFallback && attempt === 0) {
          // Only an explicit bounded GPU allocation error can trigger a second, CPU-only request.
          let body: unknown;
          try { body = await boundedJson(response, attemptSignal, 8192); } catch { signal.throwIfAborted(); }
          let modelBytes: number | undefined;
          if (canRetryOllamaOnCpu(body, options, 1, Number.MAX_SAFE_INTEGER)) {
            try {
              const tagsUrl = ollamaGenerationEndpoint(config.baseUrl).replace(/\/api\/chat$/u, '/api/tags');
              const tags = await fetchWithDeadline(this.fetcher, tagsUrl, { signal: attemptSignal, redirect: 'error' }, attemptSignal);
              if (tags.ok) modelBytes = ollamaInstalledModelBytes(await boundedJson(tags, attemptSignal, MAX_MODEL_CATALOG_BYTES), payload.model);
              else void tags.body?.cancel().catch(() => {});
            } catch { signal.throwIfAborted(); }
          }
          if (modelBytes && canRetryOllamaOnCpu(body, options, modelBytes)) {
            if (beforeAttempt && !beforeAttempt()) throw new ProviderAttemptLimitError();
            response = await send(true);
            if (!response.ok) return { response, signal: attemptSignal };
          } else {
            response = new Response(null, { status: response.status });
          }
        }
        if (options && response.ok) {
          if (payload.stream === true) response = ollamaNdjsonToSse(response);
          else response = Response.json(normalizeOllamaCompletion(await boundedJson(response, attemptSignal)));
        }
        const delay = response.status === 429 ? (retryAfterMs(response) ?? this.retryDelayMs) : undefined;
        if (response.status === 429 && delay !== undefined && delay > MAX_INLINE_RETRY_DELAY_MS) {
          this.rateLimitUntil.set(config.id, Math.max(this.rateLimitUntil.get(config.id) ?? 0, Date.now() + delay));
          return { response, signal: attemptSignal };
        }
        if (response.status === 429 && attempt > 0 && delay !== undefined && delay > 0) {
          this.rateLimitUntil.set(config.id, Math.max(this.rateLimitUntil.get(config.id) ?? 0, Date.now() + delay));
        }
        if (attempt === 0 && (delay !== undefined || response.status >= 500)) {
          void response.body?.cancel().catch(() => {});
          await wait(delay ?? this.retryDelayMs, signal);
          continue;
        }
        return { response, signal: attemptSignal };
      } catch (error) {
        signal?.throwIfAborted();
        if (attempt === 0 && isRetryableTransportError(error)) { await wait(this.retryDelayMs, signal); continue; }
        throw error;
      }
    }
    throw new Error('PROVIDER_FAILED');
  }

  async chat(privacy: Privacy, messages: Array<{ role: string; content: string }>, requestedModel?: string,
    requestedProvider?: string, signal?: AbortSignal, responseFormat?: StructuredOutputFormat,
    reasoningEffort?: ReasoningEffort, projectPreference?: SpecialistModelRoute, onRoute?: (route: ModelProvenance | undefined) => void): Promise<unknown> {
    const work = () => this.chatInternal(privacy, messages, requestedModel, requestedProvider, signal, responseFormat, reasoningEffort, projectPreference, onRoute);
    return this.diagnostics ? this.diagnostics.withTrace(work) : work();
  }

  private async chatInternal(privacy: Privacy, messages: Array<{ role: string; content: string }>, requestedModel?: string,
    requestedProvider?: string, signal?: AbortSignal, responseFormat?: StructuredOutputFormat,
    reasoningEffort?: ReasoningEffort, projectPreference?: SpecialistModelRoute, onRoute?: (route: ModelProvenance | undefined) => void): Promise<unknown> {
    const capability: CapabilityRequirement = [responseFormat ? 'structured-output' : 'chat', ...(reasoningEffort ? ['reasoning-effort' as const] : [])];
    const routes = await this.routes(privacy, requestedModel, requestedProvider, capability, signal, reasoningEffort, undefined, projectPreference);
    const deadline = routeDeadline(this.requestTimeoutMs, this.retryDelayMs, routes.length);
    const operationSignal = combinedSignal(signal, deadline.totalMs);
    let lastError: Error = new Error('NO_AVAILABLE_MODEL');
    for (const { config, model } of routes) {
      operationSignal.throwIfAborted();
      let lease: RegistryInferenceLease;
      try { lease = await this.acquireInference(privacy, config, operationSignal); }
      catch (error) {
        operationSignal.throwIfAborted();
        if (!retryableAdmissionFailure(error)) throw error;
        lastError = error; continue;
      }
      const routeSignal = lease.signal;
      const permit = this.circuitBreaker.acquire(config.id);
      if (!permit) { lease.release(); lastError = new Error('PROVIDER_CIRCUIT_OPEN'); continue; }
      const finish = this.diagnostics?.isEnabled() ? this.diagnostics.startSpan('model.chat') : undefined;
      const observe = this.observedRouting.start(observedIdentity(model), routingWorkload('chat', capability, reasoningEffort));
      let succeeded = false;
      let ignored = false;
      let usage: DiagnosticUsage = {};
      try {
        if (config.protocol === 'openai-responses') {
          const result = await this.openAIResponses.chat(config, model.id, messages, routeSignal, deadline.routeMs, responseFormat, reasoningEffort);
          lease.assertOwned();
          if (responseFormat && !validStructuredOutput(result, responseFormat.schema)) {
            lastError = new Error('INVALID_STRUCTURED_OUTPUT');
            continue;
          }
          if (finish) usage = diagnosticUsage(result);
          succeeded = true;
          onRoute?.(modelProvenance(model));
          return result;
        }
        const { response, signal: responseSignal } = await this.request(config, {
          model: model.id,
          messages,
          stream: false,
          ...(responseFormat ? { response_format: {
            type: 'json_schema',
            json_schema: { name: responseFormat.name, strict: true, schema: responseFormat.schema }
          } } : {}),
          ...(reasoningEffort ? { reasoning_effort: reasoningEffort } : {})
        }, routeSignal, deadline.routeMs);
        if (!response.ok) {
          if (responseFormat && [400, 404, 415, 422].includes(response.status)) {
            lastError = new Error('STRUCTURED_OUTPUT_UNSUPPORTED');
            void response.body?.cancel().catch(() => {});
            continue;
          }
          lastError = new Error(`PROVIDER_HTTP_${response.status}`);
          // Authentication can fail for one provider while another eligible
          // route remains usable. Explicit selections still produce only one
          // route, and privacy filtering is applied before this loop.
          void response.body?.cancel().catch(() => {});
          if (response.status !== 401 && response.status !== 403 && response.status !== 429 && response.status < 500) throw lastError;
          continue;
        }
        const result = await boundedJson(response, responseSignal);
        if (responseFormat && !validStructuredOutput(result, responseFormat.schema)) {
          lastError = new Error('INVALID_STRUCTURED_OUTPUT');
          continue;
        }
        lease.assertOwned();
        if (finish) usage = diagnosticUsage(result);
        succeeded = true;
        onRoute?.(modelProvenance(model));
        return result;
      } catch (error) {
        ignored = !circuitFailure(error);
        operationSignal.throwIfAborted();
        routeSignal.throwIfAborted();
        lastError = config.protocol === 'openai-responses'
          ? safeProviderError(error, responseFormat !== undefined)
          : error instanceof Error ? error : new Error('PROVIDER_FAILED');
        if (/^PROVIDER_HTTP_(?!401|403|429|5\d\d)/.test(lastError.message)) break;
      } finally {
        observe(succeeded ? 'success' : operationSignal.aborted || ignored || !circuitFailure(lastError) ? 'ignored' : 'failure');
        lease.release();
        permit.finish(succeeded ? 'success' : ignored || signal?.aborted || !circuitFailure(lastError) ? 'ignored' : 'failure');
        finish?.(operationSignal.aborted ? 'cancelled' : succeeded ? 'ok' : 'failed', usage);
      }
    }
    throw lastError;
  }

  async streamChat(privacy: Privacy, messages: Array<{ role: string; content: string }>, requestedModel?: string,
    signal?: AbortSignal, requestedProvider?: string, reasoningEffort?: ReasoningEffort, projectPreference?: SpecialistModelRoute,
    onRoute?: (route: ModelProvenance | undefined) => void): Promise<Response> {
    const work = () => this.streamChatInternal(privacy, messages, requestedModel, signal, requestedProvider, reasoningEffort, projectPreference, onRoute);
    return this.diagnostics ? this.diagnostics.withTrace(work) : work();
  }

  private async streamChatInternal(privacy: Privacy, messages: Array<{ role: string; content: string }>, requestedModel?: string,
    signal?: AbortSignal, requestedProvider?: string, reasoningEffort?: ReasoningEffort, projectPreference?: SpecialistModelRoute,
    onRoute?: (route: ModelProvenance | undefined) => void): Promise<Response> {
    const capability: CapabilityRequirement = ['chat', ...(reasoningEffort ? ['reasoning-effort' as const] : [])];
    const routes = await this.routes(privacy, requestedModel, requestedProvider, capability, signal, reasoningEffort, undefined, projectPreference, 'stream');
    const deadline = routeDeadline(this.requestTimeoutMs, this.retryDelayMs, routes.length);
    const operationSignal = combinedSignal(signal, deadline.totalMs);
    let lastError: Error = new Error('NO_AVAILABLE_MODEL');
    for (const { config, model } of routes) {
      operationSignal.throwIfAborted();
      let lease: RegistryInferenceLease;
      try { lease = await this.acquireInference(privacy, config, operationSignal); }
      catch (error) {
        operationSignal.throwIfAborted();
        if (!retryableAdmissionFailure(error)) throw error;
        lastError = error; continue;
      }
      const routeSignal = lease.signal;
      const permit = this.circuitBreaker.acquire(config.id);
      if (!permit) { lease.release(); lastError = new Error('PROVIDER_CIRCUIT_OPEN'); continue; }
      const finish = this.diagnostics?.isEnabled() ? this.diagnostics.startSpan('model.stream') : undefined;
      const observe = this.observedRouting.start(observedIdentity(model), routingWorkload('stream', capability, reasoningEffort));
      let streaming = false;
      let ignored = false;
      try {
        if (config.protocol === 'openai-responses') {
          let usage: DiagnosticUsage = {};
          const response = await this.openAIResponses.streamChat(config, model.id, messages, routeSignal, deadline.routeMs, reasoningEffort,
            finish ? value => { usage = value; } : undefined);
          const guarded = admittedStream(circuitStream(response, permit, routeSignal, signal), lease, routeSignal, signal);
          const result = finish ? diagnosticStream(guarded, finish, operationSignal, () => usage) : guarded;
          streaming = true;
          onRoute?.(modelProvenance(model));
          return observeFirstByte(result, observe, routeSignal);
        }
        const { response, signal: responseSignal } = await this.request(config,
          { model: model.id, messages, stream: true, ...(reasoningEffort ? { reasoning_effort: reasoningEffort } : {}) }, routeSignal, deadline.routeMs);
        if (!response.ok) {
          lastError = new Error(`PROVIDER_HTTP_${response.status}`);
          void response.body?.cancel().catch(() => {});
          if (response.status !== 401 && response.status !== 403 && response.status !== 429 && response.status < 500) break;
          continue;
        }
        if (!response.body || !response.headers.get('content-type')?.toLowerCase().includes('text/event-stream')) {
          lastError = new Error('PROVIDER_NOT_STREAMING');
          void response.body?.cancel().catch(() => {});
          continue;
        }
        const result = await boundedStream(response, responseSignal);
        const guarded = admittedStream(circuitStream(result, permit, routeSignal, signal), lease, responseSignal, signal);
        const traced = finish ? diagnosticStream(guarded, finish, operationSignal) : guarded;
        streaming = true;
        onRoute?.(modelProvenance(model));
        return observeFirstByte(traced, observe, routeSignal);
      } catch (error) {
        ignored = !circuitFailure(error);
        operationSignal.throwIfAborted();
        routeSignal.throwIfAborted();
        lastError = config.protocol === 'openai-responses' ? safeProviderError(error) : error instanceof Error ? error : new Error('PROVIDER_FAILED');
        if (/^PROVIDER_HTTP_(?!401|403|429|5\d\d)/.test(lastError.message)) break;
      } finally {
        if (!streaming) {
          observe(operationSignal.aborted || ignored || !circuitFailure(lastError) ? 'ignored' : 'failure');
          lease.release();
          permit.finish(ignored || signal?.aborted || !circuitFailure(lastError) ? 'ignored' : 'failure');
          finish?.(operationSignal.aborted ? 'cancelled' : 'failed');
        }
      }
    }
    throw lastError;
  }

  async chatWithTools(privacy: Privacy, messages: Array<{ role: string; content: string }>, tools: Tool[],
    requestedModel?: string, requestedProvider?: string, signal?: AbortSignal,
    beforeProviderAttempt?: () => boolean, specialistRole?: SpecialistRole, projectPreference?: SpecialistModelRoute): Promise<any> {
    const work = () => this.chatWithToolsInternal(privacy, messages, tools, requestedModel, requestedProvider, signal, beforeProviderAttempt, specialistRole, projectPreference);
    return this.diagnostics ? this.diagnostics.withTrace(work) : work();
  }

  private async chatWithToolsInternal(privacy: Privacy, messages: Array<{ role: string; content: string }>, tools: Tool[],
    requestedModel?: string, requestedProvider?: string, signal?: AbortSignal,
    beforeProviderAttempt?: () => boolean, specialistRole?: SpecialistRole, projectPreference?: SpecialistModelRoute): Promise<any> {
    signal?.throwIfAborted();
    let nativeRoutes: Array<{ config: ProviderConfig; model: Model }> = [];
    let selectionError: unknown;
    try { nativeRoutes = await this.routes(privacy, requestedModel, requestedProvider, 'tools', signal, undefined, specialistRole, projectPreference, 'tools'); }
    catch (error) {
      signal?.throwIfAborted();
      if (!(error instanceof Error) || !['NO_AVAILABLE_MODEL', 'MODEL_UNAVAILABLE_OR_FORBIDDEN'].includes(error.message)) throw error;
      selectionError = error;
    }
    // Only operator-declared, opted-in models may use the text protocol. A
    // provider's self-reported capabilities alone cannot enable this path.
    const fallbackRoutes = (this.capabilityProbeScope.getStore() ? [] :
      (await this.discoverForPrivacy(privacy, false, signal)).flatMap(probe => probe.models))
      .map(model => requestedModel || requestedProvider ? model : this.withCapabilityEvidence(model, privacy, 'tools'))
      .filter(model => model.structuredToolFallback === true && model.capabilities?.includes('chat') &&
        model.capabilities.includes('structured-output') && !model.capabilities.includes('tools') &&
        (!requestedModel || model.id === requestedModel) && (!requestedProvider || model.providerId === requestedProvider))
      .map(model => ({ model, config: this.configs.find(config => config.id === model.providerId) }))
      .filter((route): route is { model: Model; config: ProviderConfig } => !!route.config && !route.config.protocol);
    const preference = !requestedModel && !requestedProvider ? projectPreference ?? (specialistRole ? this.specialistModelRoutes[specialistRole] : undefined) : undefined;
    if (preference) fallbackRoutes.sort((a, b) => {
      const score = (route: { model: Model }) => Number(!!preference.model && route.model.id !== preference.model) +
        Number(!!preference.providerId && route.model.providerId !== preference.providerId);
      return score(a) - score(b);
    });
    const routes = [...nativeRoutes, ...fallbackRoutes].slice(0, this.maxRoutes);
    if (!routes.length) throw selectionError ?? new Error('NO_AVAILABLE_MODEL');
    const deadline = routeDeadline(this.requestTimeoutMs, this.retryDelayMs, routes.length);
    const operationSignal = combinedSignal(signal, deadline.totalMs);
    let lastError: Error = new Error('NO_AVAILABLE_MODEL');
    for (const { config, model } of routes) {
      operationSignal.throwIfAborted();
      let lease: RegistryInferenceLease;
      try { lease = await this.acquireInference(privacy, config, operationSignal); }
      catch (error) {
        operationSignal.throwIfAborted();
        if (!retryableAdmissionFailure(error)) throw error;
        lastError = error; continue;
      }
      const routeSignal = lease.signal;
      const permit = this.circuitBreaker.acquire(config.id);
      if (!permit) { lease.release(); lastError = new Error('PROVIDER_CIRCUIT_OPEN'); continue; }
      const finish = this.diagnostics?.isEnabled() ? this.diagnostics.startSpan('model.chat') : undefined;
      const observe = this.observedRouting.start(observedIdentity(model), routingWorkload('tools', 'tools'));
      let succeeded = false;
      let ignored = false;
      let usage: DiagnosticUsage = {};
      try {
        if (model.structuredToolFallback && !model.capabilities?.includes('tools') && !this.capabilityProbeScope.getStore()) {
          const fallback = prepareStructuredToolFallback(messages, tools);
          const { response, signal: responseSignal } = await this.request(config, {
            model: model.id, messages: fallback.messages, stream: false,
            response_format: { type: 'json_schema', json_schema: { name: fallback.responseFormat.name,
              strict: true, schema: fallback.responseFormat.schema } }
          }, routeSignal, deadline.routeMs, beforeProviderAttempt);
          if (!response.ok) {
            lastError = new Error(`PROVIDER_HTTP_${response.status}`);
            void response.body?.cancel().catch(() => {});
            if (response.status !== 401 && response.status !== 403 && response.status !== 429 && response.status < 500) break;
            continue;
          }
          const result = fallback.normalize(await boundedJson(response, responseSignal));
          lease.assertOwned();
          if (finish) usage = diagnosticUsage(result);
          succeeded = true;
          return result;
        }
        if (config.protocol === 'openai-responses') {
          const result = await this.openAIResponses.chatWithTools(config, model.id, messages, tools, routeSignal, deadline.routeMs, beforeProviderAttempt);
          lease.assertOwned();
          if (finish) usage = diagnosticUsage(result);
          succeeded = true;
          return result;
        }
        const { response, signal: responseSignal } = await this.request(config,
          { model: model.id, messages, tools, tool_choice: 'auto', stream: false,
            // Tool selection benefits from low-variance sampling. Keep ordinary
            // chat and other providers on their existing sampling defaults.
            ...(config.kind === 'local' && (['ollama', 'ollama-custom'].includes(config.id) || config.ollamaOptions)
              ? { temperature: 0 } : {}) }, routeSignal, deadline.routeMs,
          beforeProviderAttempt);
        if (!response.ok) {
          lastError = new Error(`PROVIDER_HTTP_${response.status}`);
          void response.body?.cancel().catch(() => {});
          if (response.status !== 401 && response.status !== 403 && response.status !== 429 && response.status < 500) break;
          continue;
        }
        const result = await boundedJson(response, responseSignal);
        lease.assertOwned();
        if (finish) usage = diagnosticUsage(result);
        succeeded = true;
        return result;
      } catch (error) {
        ignored = !circuitFailure(error);
        operationSignal.throwIfAborted();
        routeSignal.throwIfAborted();
        if (error instanceof ProviderAttemptLimitError || (error instanceof Error && error.message === 'TASK_PLAN_MODEL_CALL_BUDGET')) {
          throw new ProviderAttemptLimitError();
        }
        lastError = config.protocol === 'openai-responses' ? safeProviderError(error) : error instanceof Error ? error : new Error('PROVIDER_FAILED');
        if (/^PROVIDER_HTTP_(?!401|403|429|5\d\d)/.test(lastError.message)) break;
      } finally {
        observe(succeeded ? 'success' : operationSignal.aborted || ignored || !circuitFailure(lastError) ? 'ignored' : 'failure');
        lease.release();
        permit.finish(succeeded ? 'success' : ignored || signal?.aborted || !circuitFailure(lastError) ? 'ignored' : 'failure');
        finish?.(operationSignal.aborted ? 'cancelled' : succeeded ? 'ok' : 'failed', usage);
      }
    }
    throw lastError;
  }
}

function validStructuredOutput(response: unknown, schema: Record<string, unknown>): boolean {
  if (!isJsonObject(response) || !Array.isArray(response.choices) || response.choices.length !== 1) return false;
  const choice = response.choices[0];
  if (!isJsonObject(choice) || !isJsonObject(choice.message) || typeof choice.message.content !== 'string') return false;
  try { return validateJsonSchema(JSON.parse(choice.message.content), schema); }
  catch { return false; }
}

export function providersFromEnvironment(env: NodeJS.ProcessEnv): ProviderConfig[] {
  const localModelCapabilities = modelCapabilitiesFromEnvironment(env.ECHA_LOCAL_MODEL_CAPABILITIES);
  const ollamaOptions = ollamaOptionsFromEnvironment(env);
  const local: ProviderConfig[] = env.ECHA_OLLAMA_URL
    ? [{ id: 'ollama', kind: 'local', baseUrl: env.ECHA_OLLAMA_URL, modelCapabilities: localModelCapabilities }]
    : [
      { id: 'ollama', kind: 'local', baseUrl: 'http://127.0.0.1:11434/v1', modelCapabilities: localModelCapabilities },
      { id: 'ollama-custom', kind: 'local', baseUrl: 'http://127.0.0.1:11411/v1', modelCapabilities: localModelCapabilities }
    ];
  return [
    ...local.map(config => ({ ...config, ...(ollamaOptions ? { ollamaOptions } : {}) })),
    { id: 'openai', kind: 'cloud-gateway', baseUrl: 'https://api.openai.com/v1', apiKey: env.ECHA_OPENAI_API_KEY,
      protocol: 'openai-responses', modelCapabilities: modelCapabilitiesFromEnvironment(env.ECHA_OPENAI_MODEL_CAPABILITIES, true) },
    { id: 'omniroute', kind: 'cloud-gateway', baseUrl: env.ECHA_OMNIROUTE_URL ?? 'http://127.0.0.1:20128/v1', apiKey: env.ECHA_OMNIROUTE_KEY,
      modelCapabilities: modelCapabilitiesFromEnvironment(env.ECHA_OMNIROUTE_MODEL_CAPABILITIES),
      catalogProbeTimeoutMs: catalogTimeoutFromEnvironment(env.ECHA_OMNIROUTE_CATALOG_TIMEOUT_MS) },
    { id: 'freellmapi', kind: 'cloud-gateway', baseUrl: env.ECHA_FREELLMAPI_URL ?? 'http://localhost:3001/v1', apiKey: env.ECHA_FREELLMAPI_KEY,
      modelCapabilities: modelCapabilitiesFromEnvironment(env.ECHA_FREELLMAPI_MODEL_CAPABILITIES) }
  ];
}

function catalogTimeoutFromEnvironment(raw: string | undefined): number {
  const value = raw && /^\d{1,8}$/u.test(raw) ? Number(raw) : NaN;
  return Number.isSafeInteger(value) && value >= 100 && value <= 30_000 ? value : 30_000;
}

function modelCapabilitiesFromEnvironment(raw: string | undefined, openAiOnly = false): Record<string, ModelCapabilityDeclaration> {
  if (!raw || Buffer.byteLength(raw, 'utf8') > 512_000) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) || Object.keys(parsed).length > 500) return {};
    const declarations: Record<string, ModelCapabilityDeclaration> = {};
    const allowedCapabilities = [...OPENAI_RESPONSES_CAPABILITIES];
    for (const [id, value] of Object.entries(parsed)) {
      if (!id || id.length > MAX_MODEL_ID_LENGTH || !value || typeof value !== 'object' || Array.isArray(value)) return {};
      const item = value as Record<string, unknown>;
      if (Object.keys(item).some(key => !['capabilities', 'reasoningEfforts', 'structuredToolFallback'].includes(key)) ||
          !Array.isArray(item.capabilities) || item.capabilities.length > allowedCapabilities.length ||
          item.capabilities.some(capability => typeof capability !== 'string' || !allowedCapabilities.includes(capability as ModelCapability))) return {};
      const capabilities = [...new Set(item.capabilities as ModelCapability[])]
        .filter(capability => !openAiOnly || OPENAI_RESPONSES_CAPABILITIES.has(capability));
      if (item.structuredToolFallback !== undefined && (typeof item.structuredToolFallback !== 'boolean' ||
          (item.structuredToolFallback && (openAiOnly || !capabilities.includes('chat') ||
            !capabilities.includes('structured-output') || capabilities.includes('tools'))))) return {};
      let reasoningEfforts: ReasoningEffort[] | undefined;
      if (item.reasoningEfforts !== undefined) {
        if (!Array.isArray(item.reasoningEfforts) || !capabilities.includes('reasoning-effort') ||
            item.reasoningEfforts.length > REASONING_EFFORTS.length ||
            item.reasoningEfforts.some(effort => typeof effort !== 'string' || !REASONING_EFFORTS.includes(effort as ReasoningEffort))) return {};
        reasoningEfforts = [...new Set(item.reasoningEfforts as ReasoningEffort[])];
      }
      declarations[id] = { capabilities, ...(reasoningEfforts ? { reasoningEfforts } : {}),
        ...(item.structuredToolFallback === true ? { structuredToolFallback: true } : {}) };
    }
    return declarations;
  } catch { return {}; }
}
