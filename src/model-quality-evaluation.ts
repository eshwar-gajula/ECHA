import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { ModelRegistry, type Tool } from './models.js';
import { validateJsonSchema, isJsonObject } from './json-schema.js';
import { retrieveResearchCandidates } from './research-retrieval.js';
import { Store } from './storage.js';

const schema = { type: 'object', properties: { color: { type: 'string', enum: ['blue'] }, count: { type: 'integer', enum: [3] } },
  required: ['color', 'count'], additionalProperties: false };
const tool: Tool = { type: 'function', function: { name: 'lookup_temperature', description: 'Look up a city temperature.',
  parameters: { type: 'object', properties: { city: { type: 'string' } }, required: ['city'], additionalProperties: false } } };

/** Fixed synthetic hold-out fixtures. No private content or training data is read. */
export const MODEL_QUALITY_HOLDOUT = {
  version: '1.0.0',
  cases: [
    { id: 'literal', kind: 'chat' as const, prompt: 'Return exactly the word MAPLE and nothing else.', expected: 'MAPLE' },
    { id: 'arithmetic', kind: 'chat' as const, prompt: 'What is 17 times 6? Reply with only the integer.', expected: '102' },
    { id: 'structured', kind: 'structured' as const, prompt: 'Return a JSON object with color blue and count 3.', expected: '' },
    { id: 'tool-arguments', kind: 'tool' as const, prompt: 'Use lookup_temperature for the city Oslo. Do not call any other tool.', expected: 'Oslo' }
  ],
  retrieval: [
    { id: 'single-fact', query: 'What is the orchard irrigation schedule?', relevant: ['orchard.md'] },
    { id: 'multiple-facets', query: 'Compare battery storage and solar inverter efficiency.', relevant: ['battery.md', 'solar.md'] }
  ],
  documents: [
    { path: 'orchard.md', text: 'Orchard irrigation schedule: water every Tuesday.' },
    { path: 'battery.md', text: 'Battery storage efficiency is 91 percent.' },
    { path: 'solar.md', text: 'Solar inverter efficiency is 97 percent.' },
    { path: 'shipping.md', text: 'Shipping labels are printed every Monday.' }
  ]
};

type QualityCase = typeof MODEL_QUALITY_HOLDOUT.cases[number];
export type QualityObservation = { content?: unknown; toolCalls?: unknown };
export type QualityAdapter = {
  evidence: 'controlled-fixture' | 'live-local-ollama';
  execute: (item: QualityCase, signal: AbortSignal) => Promise<QualityObservation>;
};

export function scoreRetrieval(ranked: readonly string[], relevant: readonly string[], k: number) {
  if (!Number.isSafeInteger(k) || k < 1 || k > 50 || !relevant.length || new Set(relevant).size !== relevant.length) {
    throw new Error('INVALID_RETRIEVAL_METRICS');
  }
  const expected = new Set(relevant), seen = new Set<string>(), positions: number[] = [];
  // Duplicate results consume their original rank positions without earning
  // additional relevance credit. Deduplicating first would promote later hits.
  for (let index = 0; index < Math.min(k, ranked.length); index++) {
    const id = ranked[index]!;
    if (!seen.has(id) && expected.has(id)) positions.push(index + 1);
    seen.add(id);
  }
  const dcg = positions.reduce((sum, position) => sum + 1 / Math.log2(position + 1), 0);
  const ideal = Array.from({ length: Math.min(k, expected.size) }, (_, index) => 1 / Math.log2(index + 2))
    .reduce((sum, value) => sum + value, 0);
  return { recallAtK: positions.length / expected.size, reciprocalRank: positions.length ? 1 / positions[0]! : 0,
    ndcgAtK: dcg / ideal };
}

function scoreOutput(item: QualityCase, output: QualityObservation) {
  if (item.kind === 'tool') {
    if (!Array.isArray(output.toolCalls) || output.toolCalls.length !== 1) return false;
    const call = output.toolCalls[0] as unknown;
    if (!isJsonObject(call) || call.type !== 'function' || !isJsonObject(call.function) ||
        call.function.name !== tool.function.name || typeof call.function.arguments !== 'string' ||
        call.function.arguments.length > 2048) return false;
    try {
      const args: unknown = JSON.parse(call.function.arguments);
      return isJsonObject(args) && Object.keys(args).length === 1 && args.city === item.expected;
    } catch { return false; }
  }
  if (typeof output.content !== 'string' || output.content.length > 16_384) return false;
  if (item.kind === 'chat') return output.content.trim() === item.expected;
  try { return validateJsonSchema(JSON.parse(output.content) as unknown, schema); }
  catch { return false; }
}

/** Scores bounded output without retaining generated text or tool arguments. */
export async function runModelQualityEvaluation(adapter: QualityAdapter, consent: boolean, timeoutMs = 60_000) {
  if (consent !== true || !Number.isSafeInteger(timeoutMs) || timeoutMs < 1000 || timeoutMs > 120_000) {
    throw new Error('QUALITY_EVALUATION_CONSENT_OR_TIMEOUT');
  }
  const results: Array<{ id: string; kind: QualityCase['kind']; correct: boolean; outcome: 'scored' | 'timeout' | 'error'; elapsedMs: number }> = [];
  for (const item of MODEL_QUALITY_HOLDOUT.cases) {
    const controller = new AbortController();
    let timer: NodeJS.Timeout | undefined, timedOut = false;
    const start = performance.now();
    try {
      const output = await Promise.race([adapter.execute(item, controller.signal), new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => { timedOut = true; controller.abort(); reject(new Error('QUALITY_TIMEOUT')); }, timeoutMs);
      })]);
      results.push({ id: item.id, kind: item.kind, correct: scoreOutput(item, output), outcome: 'scored', elapsedMs: performance.now() - start });
    } catch {
      results.push({ id: item.id, kind: item.kind, correct: false, outcome: timedOut ? 'timeout' : 'error', elapsedMs: performance.now() - start });
    } finally { if (timer) clearTimeout(timer); }
  }
  const store = new Store(':memory:');
  try {
    const project = store.createProject('Synthetic quality evaluation');
    const documents = MODEL_QUALITY_HOLDOUT.documents.map(doc => ({ path: doc.path, content: doc.text,
      sha256: createHash('sha256').update(doc.text).digest('hex'), bytes: Buffer.byteLength(doc.text), modifiedAt: '2025-01-01T00:00:00.000Z' }));
    store.syncKnowledgeDocuments(project.id, resolve(tmpdir(), 'echa-synthetic-evaluation'), documents, null);
    const retrieval = MODEL_QUALITY_HOLDOUT.retrieval.map(item => {
      const ranked = retrieveResearchCandidates(item.query, (query, limit) => store.searchDistinctKnowledgeDocuments(project.id, query, limit));
      return { id: item.id, ...scoreRetrieval(ranked.map(result => result.path), item.relevant, 4) };
    });
    const accuracy = results.filter(result => result.correct).length / results.length;
    return { schemaVersion: 1, datasetVersion: MODEL_QUALITY_HOLDOUT.version,
      datasetSha256: createHash('sha256').update(JSON.stringify(MODEL_QUALITY_HOLDOUT)).digest('hex'),
      evidence: adapter.evidence, accuracy, results, retrieval, retrievalEvidence: 'synthetic-local-index' as const };
  } finally { store.close(); }
}

/** Registry adapter uses the application's actual chat/tool/structured paths. */
export function modelQualityRegistryAdapter(registry: ModelRegistry, model: string, evidence: QualityAdapter['evidence']): QualityAdapter {
  return { evidence, async execute(item, signal) {
    const messages = [{ role: 'user', content: item.prompt }];
    const response: unknown = item.kind === 'tool'
      ? await registry.chatWithTools('local-only', messages, [tool], model, 'ollama', signal)
      : await registry.chat('local-only', messages, model, 'ollama', signal,
        item.kind === 'structured' ? { name: 'quality_result', schema } : undefined);
    if (!isJsonObject(response) || !Array.isArray(response.choices) || response.choices.length !== 1 ||
        !isJsonObject(response.choices[0]) || !isJsonObject(response.choices[0].message)) throw new Error('QUALITY_RESPONSE_INVALID');
    return { content: response.choices[0].message.content, toolCalls: response.choices[0].message.tool_calls };
  } };
}
