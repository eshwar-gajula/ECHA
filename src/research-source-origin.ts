import { validateResearchUrl } from './remote-research-source.js';

/** Treat the conventional www alias as the same host for source-diversity
 * review. Other subdomains remain distinct and cannot establish independence. */
export function researchSourceOrigin(raw: string): string {
  const url = validateResearchUrl(raw);
  url.hostname = url.hostname.replace(/^www\./u, '');
  return url.origin;
}
