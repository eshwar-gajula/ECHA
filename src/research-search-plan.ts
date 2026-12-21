import { researchQueryCandidates } from './research-retrieval.js';
import { containsLikelySecretContent } from './workspace-policy.js';
import { hasUnsafeResearchText } from './research-review-context.js';

export type ResearchSearchPlan = { queries: Array<{ query: string; purpose: 'objective' | 'focused' }> };

/** Prepare editable local search suggestions. This function makes no network requests. */
export function planResearchSearch(objective: string): ResearchSearchPlan {
  if (typeof objective !== 'string' || !objective.trim() || objective.length > 300 ||
      /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/u.test(objective) || hasUnsafeResearchText(objective) || containsLikelySecretContent(objective)) {
    throw new Error('RESEARCH_SEARCH_QUERY_INVALID');
  }
  const original = objective.trim();
  const queries: ResearchSearchPlan['queries'] = [{ query: original, purpose: 'objective' }];
  const seen = new Set([original.toLocaleLowerCase()]);
  // Search shorter combinations of the objective's own terms. No additional
  // facts or names are inferred, and every suggestion remains editable.
  for (const query of researchQueryCandidates(original)) {
    const key = query.toLocaleLowerCase();
    if (query.split(' ').length < 2 || seen.has(key)) continue;
    seen.add(key); queries.push({ query, purpose: 'focused' });
    if (queries.length === 4) break;
  }
  return { queries };
}
