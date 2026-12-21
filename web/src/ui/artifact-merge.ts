type Edit = { start: number; end: number; text: string };

function splitsSurrogate(text: string, index: number): boolean {
  const left = text.charCodeAt(index - 1), right = text.charCodeAt(index);
  return left >= 0xd800 && left <= 0xdbff && right >= 0xdc00 && right <= 0xdfff;
}

/** Describe the smallest contiguous change against the shared saved base. */
function singleEdit(base: string, next: string): Edit | null {
  if (base === next) return null;
  let start = 0;
  while (start < base.length && start < next.length && base[start] === next[start]) start++;
  if (splitsSurrogate(base, start) || splitsSurrogate(next, start)) start--;
  let suffix = 0;
  while (suffix < base.length - start && suffix < next.length - start &&
    base[base.length - 1 - suffix] === next[next.length - 1 - suffix]) suffix++;
  if (splitsSurrogate(base, base.length - suffix) || splitsSurrogate(next, next.length - suffix)) suffix--;
  return { start, end: base.length - suffix, text: next.slice(start, next.length - suffix) };
}

/** Merge disjoint edits conservatively. Overlapping changes require manual review. */
export function mergeArtifactDraft(base: string, draft: string, latest: string): string | null {
  if (draft === latest) return draft;
  const local = singleEdit(base, draft), remote = singleEdit(base, latest);
  if (!local) return latest;
  if (!remote) return draft;
  // Insertions at the same position or at an edit boundary need a human decision.
  const before = (a: Edit, b: Edit) => a.end < b.start || (a.end === b.start && a.start !== a.end && b.start !== b.end);
  if (!before(local, remote) && !before(remote, local)) return null;
  const [first, second] = before(local, remote) ? [local, remote] : [remote, local];
  return base.slice(0, first.start) + first.text + base.slice(first.end, second.start) + second.text + base.slice(second.end);
}
