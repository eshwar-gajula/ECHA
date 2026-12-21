export type WorkspaceExactEdit = { oldText: string; newText: string };

/** Apply a bounded set of exact replacements against the original text.
 * Resolve every range first so one edit cannot change the meaning of another.
 * Overlapping or ambiguous matches require the caller to read and revise.
 */
export function applyWorkspaceExactEdits(original: string, edits: unknown): string {
  if (typeof original !== 'string' || Buffer.byteLength(original) > 65_536 || original.includes('\0') ||
      !Array.isArray(edits) || edits.length < 1 || edits.length > 16) throw new Error('INVALID_PATCH_PROPOSAL');
  const ranges: Array<{ start: number; end: number; replacement: string }> = [];
  let bytes = 0;
  for (const edit of edits) {
    if (!edit || typeof edit !== 'object' || Array.isArray(edit) || Object.keys(edit).length !== 2 ||
        typeof edit.oldText !== 'string' || !edit.oldText || typeof edit.newText !== 'string' ||
        edit.oldText === edit.newText || edit.oldText.includes('\0') || edit.newText.includes('\0')) {
      throw new Error('INVALID_PATCH_PROPOSAL');
    }
    bytes += Buffer.byteLength(edit.oldText) + Buffer.byteLength(edit.newText);
    if (bytes > 65_536) throw new Error('INVALID_PATCH_PROPOSAL');
    const start = original.indexOf(edit.oldText);
    if (start < 0 || original.indexOf(edit.oldText, start + 1) !== -1) throw new Error('PATCH_MATCH_NOT_UNIQUE');
    ranges.push({ start, end: start + edit.oldText.length, replacement: edit.newText });
  }
  ranges.sort((a, b) => a.start - b.start);
  for (let i = 1; i < ranges.length; i++) {
    if (ranges[i]!.start < ranges[i - 1]!.end) throw new Error('PATCH_EDITS_OVERLAP');
  }
  let result = original;
  for (const range of ranges.reverse()) result = result.slice(0, range.start) + range.replacement + result.slice(range.end);
  if (Buffer.byteLength(result) > 65_536 || result === original) throw new Error('INVALID_PATCH_PROPOSAL');
  return result;
}
