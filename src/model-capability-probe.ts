import { createHash } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { StructuredOutputFormat, Tool } from './models.js';
import type { ModelRegistry, Privacy } from './models.js';

export const PROBE_CAPABILITIES = ['chat', 'stream', 'structured-output', 'tools'] as const;
export type ProbeCapability = typeof PROBE_CAPABILITIES[number];
export type CapabilityOutcome = 'passed' | 'invalid-result' | 'authentication-required' | 'unavailable' | 'timeout';
export type ModelCapabilityReport = { checkedAt: string; checks: Record<ProbeCapability, { outcome: CapabilityOutcome; elapsedMs: number }> };

/** Treat persisted diagnostic records as untrusted after a restart. */
export function recentCapabilityReport(value: unknown, now = Date.now()): ModelCapabilityReport | null {
  if (!value || typeof value !== 'object') return null;
  const report = value as Partial<ModelCapabilityReport>;
  if (typeof report.checkedAt !== 'string' || !report.checks || typeof report.checks !== 'object') return null;
  const checked = Date.parse(report.checkedAt);
  if (!Number.isFinite(checked) || checked > now || now - checked > 15 * 60_000) return null;
  for (const capability of PROBE_CAPABILITIES) {
    const check = report.checks[capability];
    if (!check || !['passed', 'invalid-result', 'authentication-required', 'unavailable', 'timeout'].includes(check.outcome) ||
        !Number.isSafeInteger(check.elapsedMs) || check.elapsedMs < 0 || check.elapsedMs > 300_000) return null;
  }
  return report as ModelCapabilityReport;
}
type Messages = Array<{ role: string; content: string }>;
type ProbeOperations = {
  chat(messages: Messages, format?: StructuredOutputFormat): Promise<unknown>;
  stream(messages: Messages): Promise<Response>;
  tools(messages: Messages, tools: Tool[]): Promise<unknown>;
};
const object = (value: unknown): value is Record<string, any> => !!value && typeof value === 'object' && !Array.isArray(value);
function message(value: unknown): Record<string, any> | undefined {
  if (!object(value) || !Array.isArray(value.choices) || !object(value.choices[0]) || !object(value.choices[0].message)) return undefined;
  return value.choices[0].message;
}

/** Read only bounded protocol evidence; never retain provider text in the report. */
export async function inspectProbeStream(response: Response, signal: AbortSignal): Promise<boolean> {
  if (!response.ok || !response.body || !response.headers.get('content-type')?.toLowerCase().includes('text/event-stream')) {
    // Provider stream cancellation can be non-cooperative. Do not let it hold
    // the diagnostics lock or prevent subsequent probes from completing.
    void response.body?.cancel().catch(() => {}); return false;
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let pending = '', data: string[] = [], output = '', frames = 0, bytes = 0, terminal = false;
  const abort = () => { void reader.cancel(signal.reason).catch(() => {}); };
  signal.addEventListener('abort', abort, { once: true });
  const line = (value: string) => {
    if (value.startsWith('data:')) { data.push(value.slice(5).replace(/^ /u, '')); return; }
    if (value !== '' || !data.length) return;
    const frame = data.join('\n'); data = [];
    if (frame === '[DONE]') { terminal = true; return; }
    const parsed: unknown = JSON.parse(frame);
    if (!object(parsed) || 'error' in parsed || !Array.isArray(parsed.choices)) throw new Error('INVALID_PROBE_STREAM');
    const choice = parsed.choices[0];
    if (!object(choice)) return;
    if (typeof choice.finish_reason === 'string') terminal = true;
    const content = object(choice.delta) ? choice.delta.content : undefined;
    if (typeof content === 'string' && content.length) { frames++; output += content; }
  };
  try {
    while (!terminal) {
      signal.throwIfAborted();
      const part = await reader.read();
      if (part.done) { pending += decoder.decode(); break; }
      bytes += part.value.byteLength;
      if (bytes > 65536 || output.length > 8192) throw new Error('INVALID_PROBE_STREAM');
      pending += decoder.decode(part.value, { stream: true });
      for (;;) {
        const index = pending.search(/[\r\n]/u);
        if (index < 0 || (pending[index] === '\r' && index === pending.length - 1)) break;
        const width = pending[index] === '\r' && pending[index + 1] === '\n' ? 2 : 1;
        line(pending.slice(0, index)); pending = pending.slice(index + width);
        if (terminal) break;
      }
    }
    signal.throwIfAborted();
    // Some models omit the label while still streaming the requested sequence.
    const expected = /\bSTREAM\b/iu.test(output) || /\bone\s+two\s+three\s+four\s+five\b/iu.test(output);
    return terminal && frames > 1 && expected;
  } finally {
    signal.removeEventListener('abort', abort);
    void reader.cancel().catch(() => {}); reader.releaseLock();
  }
}

export async function inspectModelCapabilities(operations: ProbeOperations, signal: AbortSignal): Promise<ModelCapabilityReport> {
  const checks = {} as ModelCapabilityReport['checks'];
  const check = async (capability: ProbeCapability, work: () => Promise<boolean>) => {
    if (signal.aborted) {
      if (signal.reason?.name !== 'TimeoutError') signal.throwIfAborted();
      checks[capability] = { outcome: 'timeout', elapsedMs: 0 }; return;
    }
    const start = performance.now();
    let outcome: CapabilityOutcome;
    try { outcome = await work() ? 'passed' : 'invalid-result'; }
    catch (error) {
      if (signal.aborted) { if (signal.reason?.name !== 'TimeoutError') signal.throwIfAborted(); outcome = 'timeout'; }
      else if (error instanceof Error && /^PROVIDER_HTTP_(401|403)$/u.test(error.message)) outcome = 'authentication-required';
      else if (error instanceof Error && ['INVALID_STRUCTURED_OUTPUT', 'STRUCTURED_OUTPUT_UNSUPPORTED', 'PROVIDER_NOT_STREAMING'].includes(error.message)) outcome = 'invalid-result';
      else if (error instanceof Error && error.name === 'TimeoutError') outcome = 'timeout';
      else outcome = 'unavailable';
    }
    checks[capability] = { outcome, elapsedMs: Math.min(300000, Math.round(performance.now() - start)) };
  };
  const user = (content: string): Messages => [{ role: 'user', content }];
  await check('chat', async () => { const result = message(await operations.chat(user('Reply with exactly READY.'))); return typeof result?.content === 'string' && result.content.includes('READY'); });
  await check('stream', async () => inspectProbeStream(await operations.stream(user('Reply with STREAM one two three four five.')), signal));
  await check('structured-output', async () => {
    const result = message(await operations.chat(user('Set answer to 7.'), { name: 'probe_answer', schema: {
      type: 'object', properties: { answer: { type: 'integer' } }, required: ['answer'], additionalProperties: false } }));
    try { return typeof result?.content === 'string' && JSON.parse(result.content)?.answer === 7; } catch { return false; }
  });
  await check('tools', async () => {
    const result = message(await operations.tools(user('Call add_numbers with a=2 and b=3. Use the tool.'), [{ type: 'function', function: {
      name: 'add_numbers', description: 'Add two integers', parameters: { type: 'object', properties: {
        a: { type: 'integer' }, b: { type: 'integer' } }, required: ['a', 'b'], additionalProperties: false } } }]));
    const call = Array.isArray(result?.tool_calls) ? result.tool_calls[0]?.function : undefined;
    try { const args = typeof call?.arguments === 'string' ? JSON.parse(call.arguments) : call?.arguments;
      return call?.name === 'add_numbers' && args?.a === 2 && args?.b === 3; } catch { return false; }
  });
  return { checkedAt: new Date().toISOString(), checks };
}

/** Bounded diagnostic history. Identifiers are hashed and no prompt, output, URL or credential is stored. */
export class ModelCapabilityHistory {
  private routeKeys = new Set<string>();
  private keysCheckedAt = 0;
  constructor(private readonly db: DatabaseSync) {
    db.exec(`CREATE TABLE IF NOT EXISTS model_capability_history (
      route_key TEXT PRIMARY KEY, checked_ms INTEGER NOT NULL, report TEXT NOT NULL)`);
  }
  private key(providerId: string, modelId: string, privacy: string, binding?: string): string {
    return createHash('sha256').update(JSON.stringify(binding ? [providerId, modelId, privacy, binding] : [providerId, modelId, privacy])).digest('hex');
  }
  get(providerId: string, modelId: string, privacy: string, binding?: string): ModelCapabilityReport | null {
    const row = this.db.prepare('SELECT report FROM model_capability_history WHERE route_key=?').get(this.key(providerId, modelId, privacy, binding)) as { report: string } | undefined;
    if (!row) return null;
    try { return JSON.parse(row.report) as ModelCapabilityReport; } catch { return null; }
  }
  /** Avoid a database query per catalog entry when routing large provider catalogs. */
  routingEvidence(providerId: string, modelId: string, privacy: string, binding: string): unknown {
    if (Date.now() - this.keysCheckedAt > 5000) {
      const rows = this.db.prepare('SELECT route_key FROM model_capability_history').all() as Array<{ route_key: string }>;
      this.routeKeys = new Set(rows.map(row => row.route_key));
      this.keysCheckedAt = Date.now();
    }
    return this.routeKeys.has(this.key(providerId, modelId, privacy, binding)) ? this.get(providerId, modelId, privacy, binding) : null;
  }
  hasRecords(): boolean { return !!this.db.prepare('SELECT 1 FROM model_capability_history LIMIT 1').get(); }
  record(providerId: string, modelId: string, privacy: string, report: ModelCapabilityReport, binding?: string): void {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.db.prepare(`INSERT INTO model_capability_history(route_key,checked_ms,report) VALUES(?,?,?)
        ON CONFLICT(route_key) DO UPDATE SET checked_ms=excluded.checked_ms,report=excluded.report`)
        .run(this.key(providerId, modelId, privacy, binding), Date.parse(report.checkedAt), JSON.stringify(report));
      this.db.exec(`DELETE FROM model_capability_history WHERE route_key IN (SELECT route_key FROM model_capability_history
        ORDER BY checked_ms DESC, route_key LIMIT -1 OFFSET 256)`);
      this.db.exec('COMMIT');
      this.keysCheckedAt = 0;
    } catch (error) { this.db.exec('ROLLBACK'); throw error; }
  }
}

/** One explicit probe at a time prevents accidental bursts of paid inference. */
export class ModelCapabilityDiagnostics {
  private active = false;
  private readonly history: ModelCapabilityHistory;
  constructor(db: DatabaseSync) { this.history = new ModelCapabilityHistory(db); }
  get(providerId: string, modelId: string, privacy: Privacy, binding?: string) { return this.history.get(providerId, modelId, privacy, binding); }
  routingEvidence(providerId: string, modelId: string, privacy: Privacy, binding: string) {
    return this.history.routingEvidence(providerId, modelId, privacy, binding);
  }
  hasRecords() { return this.history.hasRecords(); }
  async verify(registry: ModelRegistry, privacy: Privacy, providerId: string, modelId: string, parent: AbortSignal) {
    if (this.active) throw new Error('CAPABILITY_PROBE_BUSY');
    this.active = true;
    try {
      const signal = AbortSignal.any([parent, AbortSignal.timeout(90_000)]);
      const binding = await registry.resolveCapabilityBinding(providerId, modelId, signal);
      const result = await registry.verifyCapabilities(privacy, providerId, modelId, signal);
      parent.throwIfAborted();
      const currentBinding = await registry.resolveCapabilityBinding(providerId, modelId, signal);
      if (binding !== currentBinding) throw new Error('CAPABILITY_MODEL_CHANGED');
      if (binding) this.history.record(providerId, modelId, privacy, result, binding);
      return result;
    } finally { this.active = false; }
  }
}
