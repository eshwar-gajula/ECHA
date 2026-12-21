import { Type } from 'typebox';
import { searchSearxng, type ResearchSearchResult, type SearxResearchOptions } from './searxng-research.js';
import { containsLikelySecretContent } from './workspace-policy.js';
import { researchSourceOrigin } from './research-source-origin.js';
import { hasUnsafeResearchText } from './research-review-context.js';

export const researchMultiSearchInput = Type.Object({
  queries: Type.Array(Type.String({ minLength: 1, maxLength: 300 }), { minItems: 1, maxItems: 4 }),
  consent: Type.Literal(true)
}, { additionalProperties: false });

export type ResearchMultiSearch = {
  queries: Array<{ query: string; state: 'complete' | 'unavailable' }>;
  results: Array<ResearchSearchResult & { matchedQueries: number[] }>;
};

export const researchMultiSearchResponse = Type.Object({
  queries: Type.Array(Type.Object({ query: Type.String({ maxLength: 300 }), state: Type.Union([Type.Literal('complete'), Type.Literal('unavailable')]) }, { additionalProperties: false }), { minItems: 1, maxItems: 4 }),
  results: Type.Array(Type.Object({ url: Type.String(), title: Type.String(), snippet: Type.String(),
    engines: Type.Array(Type.String()), publishedAt: Type.Union([Type.String(), Type.Null()]),
    matchedQueries: Type.Array(Type.Integer({ minimum: 0, maximum: 3 }), { minItems: 1, maxItems: 4 }) }, { additionalProperties: false }), { maxItems: 20 })
}, { additionalProperties: false });

/** Give each distinct HTTPS origin a chance before filling further slots.
 * Within an origin, and within each round, retain reciprocal-rank order.
 * Different origins are a breadth signal and do not prove independent publishers. */
export function diversifyResearchOrigins<T extends { url: string }>(ranked: readonly T[], limit: number): T[] {
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 20 || ranked.length > 80) throw new Error('INVALID_RESEARCH_SEARCH_LIMIT');
  const remaining = [...ranked], selected: T[] = [];
  while (remaining.length && selected.length < limit) {
    const origins = new Set<string>();
    for (let index = 0; index < remaining.length && selected.length < limit;) {
      const item = remaining[index]!;
      let origin: string;
      try { origin = researchSourceOrigin(item.url); } catch { throw new Error('INVALID_RESEARCH_SEARCH_RESULT'); }
      if (origins.has(origin)) { index++; continue; }
      origins.add(origin); selected.push(item); remaining.splice(index, 1);
    }
  }
  return selected;
}

/** Search only the explicitly reviewed queries, with at most two provider requests
 * in flight. Partial provider failures remain visible to the caller. */
export async function searchResearchQueries(projectId: string, input: readonly string[], consent: boolean,
  options: SearxResearchOptions, signal?: AbortSignal): Promise<ResearchMultiSearch> {
  if (!consent) throw new Error('RESEARCH_SEARCH_CONSENT_REQUIRED');
  if (options.projectPrivacy(projectId) !== 'cloud-assisted') throw new Error('RESEARCH_PRIVACY_DENIED');
  if (!Array.isArray(input) || input.length < 1 || input.length > 4 || input.some(query =>
    typeof query !== 'string' || !query.trim() || query.length > 300 ||
    /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/u.test(query) || hasUnsafeResearchText(query) || containsLikelySecretContent(query))) throw new Error('RESEARCH_SEARCH_QUERY_INVALID');
  const queries = input.map(query => query.trim());
  if (new Set(queries.map(query => query.normalize('NFKC').toLocaleLowerCase('en-US'))).size !== queries.length)
    throw new Error('RESEARCH_SEARCH_QUERY_INVALID');
  const outcomes: Array<ResearchSearchResult[] | undefined> = Array(queries.length);
  let next = 0;
  const check = () => {
    signal?.throwIfAborted();
    if (options.projectPrivacy(projectId) !== 'cloud-assisted') throw new Error('RESEARCH_PRIVACY_DENIED');
  };
  async function worker() {
    while (next < queries.length) {
      check();
      const index = next++;
      try { outcomes[index] = await searchSearxng(projectId, queries[index]!, true, options, signal); }
      catch (error) {
        check();
        if (error instanceof Error && ['RESEARCH_SEARCH_NOT_CONFIGURED', 'RESEARCH_PRIVACY_DENIED'].includes(error.message)) throw error;
        // A failed query must not discard successful independent queries.
      }
    }
  }
  // Wait for both workers even on failure so the request owns all of its work.
  const workers = await Promise.allSettled([worker(), worker()]);
  check();
  for (const worker of workers) if (worker.status === 'rejected') throw worker.reason;
  const ranked = new Map<string, { result: ResearchSearchResult; matchedQueries: number[]; score: number; order: number }>();
  let order = 0;
  for (const [index, results] of outcomes.entries()) {
    for (const [rank, result] of (results ?? []).entries()) {
      const previous = ranked.get(result.url);
      if (previous) { previous.matchedQueries.push(index); previous.score += 1 / (60 + rank + 1); }
      else ranked.set(result.url, { result, matchedQueries: [index], score: 1 / (60 + rank + 1), order: order++ });
    }
  }
  return {
    queries: queries.map((query, index) => ({ query, state: outcomes[index] ? 'complete' : 'unavailable' })),
    results: diversifyResearchOrigins([...ranked.values()].sort((a, b) => b.score - a.score || a.order - b.order)
      .map(({ result, matchedQueries }) => ({ ...result, matchedQueries })), 20)
  };
}
