type Change = { start: number; end: number; lines: string[] };
const lines = (text: string) => text.match(/[^\n]*\n|[^\n]+$/gu) ?? [];

/** Conservatively merge two single contiguous line edits against the same base.
 * Ambiguous or overlapping changes require manual resolution. Preserve endings. */
export function rebaseDeveloperFileDraft(base: string, draft: string, saved: string): string | null {
  if ([base, draft, saved].some(text => typeof text !== 'string' || new TextEncoder().encode(text).byteLength > 65_536 || text.includes('\0'))) return null;
  if (draft === saved || draft === base) return saved;
  if (saved === base) return draft;
  const original = lines(base);
  const change = (text: string): Change => {
    const next = lines(text);
    let prefix = 0, suffix = 0;
    while (prefix < original.length && prefix < next.length && original[prefix] === next[prefix]) prefix++;
    while (suffix < original.length - prefix && suffix < next.length - prefix &&
      original[original.length - suffix - 1] === next[next.length - suffix - 1]) suffix++;
    return { start: prefix, end: original.length - suffix, lines: next.slice(prefix, next.length - suffix) };
  };
  const a = change(draft), b = change(saved);
  // Insertions at a shared boundary can have ambiguous ordering.
  if (a.end > b.start && b.end > a.start ||
    (a.start === a.end && a.start >= b.start && a.start <= b.end) ||
    (b.start === b.end && b.start >= a.start && b.start <= a.end)) return null;
  const merged = [...original];
  for (const edit of [a, b].sort((left, right) => right.start - left.start)) merged.splice(edit.start, edit.end - edit.start, ...edit.lines);
  const result = merged.join('');
  return new TextEncoder().encode(result).byteLength <= 65_536 ? result : null;
}
