import { researchSourceOrigin } from './research-source-origin.js';

/** Publisher-declared dates are evidence of a declaration, not independent verification of publication. */
export type PublicationEvidence = { date: string; basis: 'publisher-meta' | 'article-jsonld' };

function dateValue(value: unknown, now: number): string | null {
  if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\d(?:T\d\d:\d\d(?::\d\d(?:\.\d{1,3})?)?(?:Z|[+-]\d\d:\d\d))?$/u.test(value)) return null;
  // Date.parse accepts 24:00 as the following day. Reject normalized clock
  // values and offsets outside the ISO 8601 range before parsing.
  if (value.length > 10) {
    const clock = /^T(\d\d):(\d\d)(?::(\d\d)(?:\.\d{1,3})?)?(?:Z|([+-])(\d\d):(\d\d))$/u.exec(value.slice(10));
    if (!clock || Number(clock[1]) > 23 || Number(clock[2]) > 59 || Number(clock[3] ?? 0) > 59 ||
        Number(clock[5] ?? 0) > 14 || Number(clock[6] ?? 0) > 59 || (Number(clock[5]) === 14 && Number(clock[6]) !== 0)) return null;
  }
  const parsed = Date.parse(value);
  if (!Number.isFinite(parsed) || parsed > now || parsed < Date.UTC(1990, 0, 1)) return null;
  // Date.parse normalizes invalid calendar dates, such as February 31.
  const day = value.slice(0, 10), dayCheck = Date.parse(day);
  if (!Number.isFinite(dayCheck) || new Date(dayCheck).toISOString().slice(0, 10) !== day) return null;
  return new Date(parsed).toISOString();
}

function attributes(tag: string): Map<string, string> {
  const attrs = new Map<string, string>();
  for (const match of tag.matchAll(/\s([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/gu)) {
    const key = match[1]!.toLowerCase();
    if (!attrs.has(key)) attrs.set(key, match[2] ?? match[3] ?? '');
  }
  return attrs;
}

/** Extract only explicit publication declarations. HTTP Last-Modified and dateModified are excluded. */
export function publicationEvidence(html: string, now = Date.now(), sourceUrl?: string): PublicationEvidence | null {
  if (typeof html !== 'string' || html.length > 512_000) return null;
  const found: PublicationEvidence[] = [];
  // Consume comments and raw-text elements as whole tokens. A string inside a
  // script, comment or template must never masquerade as publisher metadata.
  const tags = /<!--[\s\S]*?(?:-->|$)|<(script|style|noscript|template|textarea|title|xmp|iframe|noembed|noframes)\b([^>]{0,2048})>([\s\S]*?)(?:<\/\1\s*>|$)|<\/?[a-z][\w:-]*(?:[^<>"']|"[^"]*"|'[^']*'){0,2048}>|<![^>]{0,2048}>/giu;
  let inHead = true, cursor = 0;
  for (const match of html.matchAll(tags)) {
    // Metadata in article cards or other body content can describe a different
    // document. Accept publisher meta only while the HTML head remains open.
    if (html.slice(cursor, match.index).trim()) inHead = false;
    cursor = match.index + match[0].length;
    const tag = /^<(\/?)([a-z][\w:-]*)\b/iu.exec(match[0]);
    if (tag) {
      const name = tag[2]!.toLowerCase();
      if ((tag[1] && ['head', 'body', 'html'].includes(name)) ||
          (!tag[1] && !['html', 'head', 'base', 'link', 'meta', 'title', 'script', 'style', 'noscript', 'template'].includes(name))) inHead = false;
    }
    if (!match[1]) {
      if (!inHead || !/^<meta\b/iu.test(match[0])) continue;
      const attrs = attributes(match[0]);
      const key = (attrs.get('property') ?? attrs.get('name') ?? '').toLowerCase();
      if (!['article:published_time', 'datepublished', 'pubdate'].includes(key)) continue;
      const date = dateValue(attrs.get('content'), now);
      if (date) found.push({ date, basis: 'publisher-meta' });
      continue;
    }
    if (match[1].toLowerCase() !== 'script' || (match[3]?.length ?? 0) > 32768 ||
        attributes(' ' + match[2]).get('type')?.toLowerCase() !== 'application/ld+json') continue;
    let data: unknown;
    try { data = JSON.parse(match[3]!); } catch { continue; }
    const root = Array.isArray(data) ? data.slice(0, 20) : [data];
    const nodes: unknown[] = [];
    for (const item of root) {
      nodes.push(item);
      if (item && typeof item === 'object' && '@graph' in item && Array.isArray(item['@graph'])) nodes.push(...item['@graph'].slice(0, 30));
    }
    for (const node of nodes) {
      if (!node || typeof node !== 'object' || !('@type' in node) || !('datePublished' in node)) continue;
      const types = Array.isArray(node['@type']) ? node['@type'] : [node['@type']];
      if (!types.some(t => ['Article', 'NewsArticle', 'BlogPosting', 'Report', 'ScholarlyArticle'].includes(String(t)))) continue;
      // Related articles often share the page's JSON-LD graph. An explicitly
      // different URL cannot establish this source's publication date.
      if (sourceUrl && !matchesSourceIdentity(node, sourceUrl)) continue;
      const date = dateValue(node.datePublished, now);
      if (date) found.push({ date, basis: 'article-jsonld' });
    }
  }
  // Conflicting declarations remain unknown, including conflicting times on the same day.
  if (!found.length || new Set(found.map(item => item.date)).size !== 1) return null;
  return found.find(item => item.basis === 'article-jsonld') ?? found[0]!;
}

function matchesSourceIdentity(node: object, sourceUrl: string): boolean {
  const record = node as Record<string, unknown>;
  const identifiers = [record.url, record['@id'], record.mainEntityOfPage].flatMap(value => {
    if (typeof value === 'string') return [value];
    if (value && typeof value === 'object') {
      const id = (value as Record<string, unknown>)['@id'];
      return typeof id === 'string' ? [id] : [];
    }
    return [];
  });
  // A graph can contain related articles without identifiers. When fetching a
  // particular page, an unbound node cannot establish that page's date.
  if (!identifiers.length) return false;
  try {
    const expected = new URL(sourceUrl);
    return identifiers.every(identifier => {
      const actual = new URL(identifier, expected);
      return actual.origin === expected.origin && actual.pathname.replace(/\/$/u, '') === expected.pathname.replace(/\/$/u, '') &&
        actual.search === expected.search;
    });
  } catch { return false; }
}

export type ResearchPassage = { sourceId: string; sha256: string; url: string; excerpt: string };
export type Corroboration = { sourceId: string; sha256: string; matchingSourceIds: string[] };

/** Exact normalized sentence overlap across distinct hosts is a review hint, not proof of independent reporting. */
export function passageCorroboration(passages: readonly ResearchPassage[]): Corroboration[] {
  if (passages.length > 32) throw new Error('RESEARCH_EVIDENCE_LIMIT');
  const prepared = passages.map(p => {
    let host = '';
    try { host = researchSourceOrigin(p.url); } catch { /* Invalid origins cannot support cross-host overlap. */ }
    const sentences = new Set(p.excerpt.slice(0, 4000).split(/\r\n|[\r\n]|(?<=[.!?])\s+/u)
      // Preserve case and compatibility characters in source quotations. Both
      // can change the meaning of technical notation or an acronym.
      .map(s => s.normalize('NFC').replace(/\s+/gu, ' ').trim())
      .filter(s => s.length >= 40 && s.length <= 500 && s.split(' ').length >= 8));
    return { ...p, host, sentences };
  });
  return prepared.map(p => ({ sourceId: p.sourceId, sha256: p.sha256, matchingSourceIds: [...new Set(prepared
    .filter(other => p.host && other.host && p.host !== other.host && p.sourceId !== other.sourceId &&
      [...p.sentences].some(sentence => other.sentences.has(sentence))).map(other => other.sourceId))] }));
}
