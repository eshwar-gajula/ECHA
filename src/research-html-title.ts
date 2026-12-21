/** Extract a bounded HTML document title without interpreting markup in comments,
 * scripts, templates or body content as publisher metadata. Unknown entities
 * make the title unsuitable for provenance, so callers use the hostname. */
export function researchHtmlTitle(html: string, fallback: string): string {
  if (typeof html !== 'string' || html.length > 512_000) return fallback;
  const tokens = /<!--[\s\S]*?(?:-->|$)|<\/?[a-z][\w:-]{0,63}(?:[^<>"']|"[^"\r\n]{0,2048}"|'[^'\r\n]{0,2048}'){0,2048}>|<![^>]{0,2048}>/giu;
  const rawElements = new Set(['script', 'style', 'noscript', 'template', 'textarea', 'xmp', 'iframe', 'noembed', 'noframes']);
  let cursor = 0;
  let match: RegExpExecArray | null;
  while ((match = tokens.exec(html))) {
    // Non-whitespace text implicitly starts the body.
    if (html.slice(cursor, match.index).trim()) return fallback;
    cursor = tokens.lastIndex;
    const tag = /^<(\/?)([a-z][\w:-]{0,63})\b/iu.exec(match[0]);
    if (!tag) continue;
    const closing = tag[1] === '/', name = tag[2]!.toLowerCase();
    if (closing && ['head', 'body', 'html'].includes(name)) return fallback;
    // The HTML parser implicitly closes the head when body content begins.
    if (!closing && !['html', 'head', 'base', 'link', 'meta', 'title', ...rawElements].includes(name)) return fallback;
    if (closing) continue;
    if (name !== 'title' && !rawElements.has(name)) continue;
    // Raw-text elements and title contents must be consumed as a whole.
    const end = new RegExp(`</${name}\\s*>`, 'giu');
    end.lastIndex = tokens.lastIndex;
    const footer = end.exec(html);
    if (!footer) return fallback;
    if (name !== 'title') { tokens.lastIndex = end.lastIndex; cursor = end.lastIndex; continue; }
    const raw = html.slice(tokens.lastIndex, footer.index);
    if (raw.length > 4096) return fallback;
    const named: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ',
      colon: ':', sol: '/', lowbar: '_', hyphen: '-', period: '.', equals: '=' };
    let unknown = false;
    const decoded = raw.replace(/&(#(?:x[\da-f]+|\d+)|[a-z][a-z\d]*);/giu, (entity: string, value: string) => {
      if (value[0] !== '#') {
        const key = value.toLowerCase();
        const replacement = Object.hasOwn(named, key) ? named[key] : undefined;
        if (replacement === undefined) { unknown = true; return ''; }
        return replacement;
      }
      const hex = /^#x/iu.test(value);
      const code = Number.parseInt(value.slice(hex ? 2 : 1), hex ? 16 : 10);
      if (!Number.isSafeInteger(code) || code < 32 || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) {
        unknown = true; return '';
      }
      return String.fromCodePoint(code);
    });
    if (unknown || /&#/u.test(decoded) || /[\u0000-\u001f\u007f]/u.test(decoded.replace(/[\t\r\n]/gu, ''))) return fallback;
    // Keep the complete bounded decoded value for the caller's secret check.
    return decoded.replace(/\s+/gu, ' ').trim() || fallback;
  }
  return fallback;
}
