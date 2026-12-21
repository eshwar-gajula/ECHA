import type { MemoryItem } from './storage.js';

const stopWords = new Set(['the', 'and', 'for', 'from', 'with', 'that', 'this', 'what', 'when', 'where', 'which', 'who', 'why',
  'how', 'are', 'was', 'were', 'does', 'did', 'can', 'could', 'should', 'would', 'have', 'has', 'please', 'about', 'your', 'you']);

/** Construct literal tokens only. FTS operators supplied by a user never
 * become query syntax. Bound the query before normalization and tokenization. */
function memoryQueryTerms(query: string): string[] {
  const prefix = query.slice(0, 2000).replace(/[\ud800-\udbff]$/u, '');
  const next = query.codePointAt(prefix.length);
  const bounded = next !== undefined && /[\p{L}\p{N}\p{M}]/u.test(String.fromCodePoint(next))
    ? prefix.replace(/[\p{L}\p{N}\p{M}]+$/u, '') : prefix;
  // Never turn a long identifier into several unrelated FTS terms. Combining
  // marks stay attached to their base letters through normalization.
  return [...new Set(bounded.normalize('NFKC').toLocaleLowerCase('und')
    .match(/[\p{L}\p{N}\p{M}]+/gu) ?? [])].filter(term => term.length >= 2 && term.length <= 40 && !stopWords.has(term)).slice(0, 24);
}

export function memoryFtsExpression(query: string): string | null {
  const terms = memoryQueryTerms(query);
  return terms.length ? terms.map(term => '"' + term + '"').join(' OR ') : null;
}

// Match the FTS index's accent-insensitive token behavior for coverage scoring.
function coverageTokens(text: string): Set<string> {
  return new Set(text.normalize('NFKC').toLocaleLowerCase('und').normalize('NFD').replace(/\p{M}/gu, '')
    .match(/[\p{L}\p{N}]+/gu) ?? []);
}

/** Prefer coverage of multiple query terms, then retain SQLite relevance and
 * bounded metadata adjustments. Single-term queries preserve the existing rank. */
export function rankMemoryCandidates(items: readonly MemoryItem[], limit: number, now = Date.now(), query = ''): MemoryItem[] {
  const terms = [...new Set(memoryQueryTerms(query).flatMap(term => [...coverageTokens(term)]))];
  return items.map((item, index) => {
    const age = Math.max(0, now - (Date.parse(item.updatedAt) || 0));
    const recency = 1 / (1 + age / (30 * 86400_000));
    const confidence = Number.isFinite(item.confidence) ? Math.max(0, Math.min(1, item.confidence)) : 0;
    const score = 1 / (10 + index) + confidence * 0.002 + recency * 0.002 + (item.memoryType === 'preference' ? 0.001 : 0);
    const words = terms.length > 1 ? coverageTokens(item.content.slice(0, 20_000)) : null;
    const coverage = words ? terms.filter(term => words.has(term)).length : 0;
    return { item, index, score, coverage };
  }).sort((a, b) => b.coverage - a.coverage || b.score - a.score || a.index - b.index).slice(0, limit).map(entry => entry.item);
}
