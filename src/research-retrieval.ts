import type { KnowledgeSearchResult } from './storage.js';

const stopWords = new Set(['about', 'after', 'again', 'also', 'and', 'are', 'because', 'been', 'being', 'but', 'can', 'compare', 'could', 'did', 'do', 'does', 'doing', 'for', 'from', 'get', 'has', 'have', 'how', 'into', 'its', 'may', 'might', 'more', 'most', 'not', 'our', 'please', 'say', 'says', 'should', 'some', 'such', 'than', 'that', 'the', 'their', 'them', 'then', 'there', 'these', 'this', 'those', 'through', 'under', 'use', 'using', 'was', 'were', 'what', 'when', 'where', 'which', 'while', 'who', 'why', 'will', 'with', 'would', 'you', 'your']);

/** Build a bounded, progressively broader local search strategy from the user's question. */
export function researchQueryCandidates(message: string): string[] {
  // Discard a token cut by the input bound. Splitting long identifiers into
  // fixed-size fragments would turn them into unrelated search terms.
  const prefix = message.slice(0, 10_000).replace(/[\ud800-\udbff]$/u, '');
  const next = message.codePointAt(prefix.length);
  const bounded = next !== undefined && /[\p{L}\p{N}\p{M}]/u.test(String.fromCodePoint(next))
    ? prefix.replace(/[\p{L}\p{N}\p{M}]+$/u, '') : prefix;
  const terms = [...new Set(bounded.normalize('NFKC').toLocaleLowerCase('und').match(/[\p{L}\p{N}\p{M}]+/gu) ?? [])]
    .filter(term => term.length >= 2 && term.length <= 64 && !stopWords.has(term)).slice(0, 8);
  const queries: string[] = [];
  const add = (query: string) => {
    if (query && query.length <= 200 && !queries.includes(query)) queries.push(query);
  };
  for (const count of [8, 6, 4, 3, 2, 1]) {
    const query = terms.slice(0, count).join(' ');
    add(query);
  }
  // Search later facets as well, even if the leading terms already matched.
  for (const term of terms) add(term);
  for (let i = 0; i < terms.length && queries.length < 16; i++) {
    const query = terms.slice(i, i + 2).join(' ');
    add(query);
  }
  return queries;
}

/** Prefer an independently relevant query facet after the first ranked result.
 * Ties retain fusion order and single-facet queries keep their original ranking. */
function diversifyResearchResults(ranked: KnowledgeSearchResult[], terms: string[], limit: number): KnowledgeSearchResult[] {
  if (terms.length < 2 || ranked.length < 2) return ranked.slice(0, limit);
  const remaining = ranked.map(result => {
    const tokens = new Set(result.excerpt.slice(0, 4000).normalize('NFKC').toLocaleLowerCase('und').match(/[\p{L}\p{N}]+/gu) ?? []);
    return { result, matches: terms.filter(term => tokens.has(term)) };
  });
  const selected: KnowledgeSearchResult[] = [], covered = new Set<string>();
  while (remaining.length && selected.length < limit) {
    let best = 0, mostNew = -1;
    if (selected.length) {
      for (const [index, candidate] of remaining.entries()) {
        const newTerms = candidate.matches.filter(term => !covered.has(term)).length;
        if (newTerms > mostNew) { best = index; mostNew = newTerms; }
      }
    }
    const [chosen] = remaining.splice(best, 1);
    selected.push(chosen!.result);
    for (const term of chosen!.matches) covered.add(term);
  }
  return selected;
}

/** Fuse bounded local searches by content hash, retaining one attributable passage per distinct file version. */
export function retrieveResearchCandidates(message: string, search: (query: string, limit: number) => KnowledgeSearchResult[] | undefined,
  signal?: AbortSignal, candidateLimit = 4): KnowledgeSearchResult[] {
  if (!Number.isSafeInteger(candidateLimit) || candidateLimit < 1 || candidateLimit > 16) throw new Error('INVALID_RESEARCH_CANDIDATE_LIMIT');
  const ranked = new Map<string, { result: KnowledgeSearchResult; score: number; bestWeight: number; order: number }>();
  let order = 0;
  const queries = researchQueryCandidates(message);
  for (const query of queries) {
    signal?.throwIfAborted();
    const weight = query.split(' ').length;
    const seen = new Set<string>();
    // Duplicate copies can otherwise occupy every search result and citation slot.
    // Overfetch within the storage query limit and rank by distinct versions.
    const matches = search(query, 16) ?? [];
    for (const result of matches.slice(0, 16)) {
      const key = result.sha256;
      if (seen.has(key)) continue;
      seen.add(key);
      const contribution = weight / seen.size;
      const existing = ranked.get(key);
      if (!existing) ranked.set(key, { result, score: contribution, bestWeight: contribution, order: order++ });
      else {
        existing.score += contribution;
        if (contribution > existing.bestWeight) { existing.result = result; existing.bestWeight = contribution; }
      }
    }
  }
  signal?.throwIfAborted();
  const ordered = [...ranked.values()].sort((a, b) => b.score - a.score || a.order - b.order).map(item => item.result);
  return diversifyResearchResults(ordered, queries[0]?.split(' ') ?? [], candidateLimit);
}
