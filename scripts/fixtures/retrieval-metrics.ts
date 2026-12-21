/** Binary relevance metrics over ranked, unique IDs. Missing results contribute zero. */
export function retrievalMetrics(ranked: readonly string[], relevant: readonly string[], k: number) {
  if (!Number.isSafeInteger(k) || k < 1 || k > 100 || !relevant.length) throw new Error('INVALID_METRIC_INPUT');
  const truth = new Set(relevant), seen = new Set<string>();
  let hits = 0, reciprocalRank = 0, dcg = 0;
  ranked.slice(0, k).forEach((id, index) => {
    if (seen.has(id)) return;
    seen.add(id);
    if (truth.has(id)) { hits++; if (!reciprocalRank) reciprocalRank = 1 / (index + 1); dcg += 1 / Math.log2(index + 2); }
  });
  let ideal = 0;
  for (let i = 0; i < Math.min(truth.size, k); i++) ideal += 1 / Math.log2(i + 2);
  return { recall: hits / truth.size, reciprocalRank, ndcg: dcg / ideal };
}
