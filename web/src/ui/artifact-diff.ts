export type ArtifactDiffLine = {
  kind: 'same' | 'added' | 'removed';
  text: string;
  beforeLine: number | null;
  afterLine: number | null;
};

export type ArtifactDiff = { lines: ArtifactDiffLine[]; truncated: boolean };

const MAX_DIFF_CELLS = 160_000;
const MAX_RENDERED_DIFF_LINES = 1_200;

/** Bounded line diff for artifact previews. Large documents degrade to a compact summary. */
export function diffArtifactLines(before: string, after: string): ArtifactDiff {
  const oldLines = before.split(/\r?\n/u);
  const newLines = after.split(/\r?\n/u);
  let prefix = 0;
  while (prefix < oldLines.length && prefix < newLines.length && oldLines[prefix] === newLines[prefix]) prefix += 1;
  let suffix = 0;
  while (suffix < oldLines.length - prefix && suffix < newLines.length - prefix &&
    oldLines[oldLines.length - 1 - suffix] === newLines[newLines.length - 1 - suffix]) suffix += 1;

  const oldEnd = oldLines.length - suffix;
  const newEnd = newLines.length - suffix;
  const oldMiddleLength = oldEnd - prefix;
  const newMiddleLength = newEnd - prefix;
  const middleCells = oldMiddleLength * newMiddleLength;
  if (!Number.isSafeInteger(middleCells) || middleCells > MAX_DIFF_CELLS) {
    const lines: ArtifactDiffLine[] = [];
    for (let index = 0; index < prefix; index += 1) {
      lines.push({ kind: 'same', text: oldLines[index] ?? '', beforeLine: index + 1, afterLine: index + 1 });
    }
    lines.push({ kind: 'removed', text: `… ${oldMiddleLength} earlier line${oldMiddleLength === 1 ? '' : 's'} omitted from this large diff`, beforeLine: null, afterLine: null });
    lines.push({ kind: 'added', text: `… ${newMiddleLength} newer line${newMiddleLength === 1 ? '' : 's'} omitted from this large diff`, beforeLine: null, afterLine: null });
    for (let offset = suffix; offset > 0; offset -= 1) {
      const oldIndex = oldLines.length - offset;
      const newIndex = newLines.length - offset;
      lines.push({ kind: 'same', text: oldLines[oldIndex] ?? '', beforeLine: oldIndex + 1, afterLine: newIndex + 1 });
    }
    return { lines: lines.slice(0, MAX_RENDERED_DIFF_LINES), truncated: true };
  }

  const width = newMiddleLength + 1;
  const table = new Uint32Array((oldMiddleLength + 1) * width);
  for (let oldIndex = oldMiddleLength - 1; oldIndex >= 0; oldIndex -= 1) {
    for (let newIndex = newMiddleLength - 1; newIndex >= 0; newIndex -= 1) {
      const cell = oldIndex * width + newIndex;
      table[cell] = oldLines[prefix + oldIndex] === newLines[prefix + newIndex]
        ? 1 + (table[(oldIndex + 1) * width + newIndex + 1] ?? 0)
        : Math.max(table[(oldIndex + 1) * width + newIndex] ?? 0, table[oldIndex * width + newIndex + 1] ?? 0);
    }
  }

  const lines: ArtifactDiffLine[] = [];
  for (let index = 0; index < prefix; index += 1) {
    lines.push({ kind: 'same', text: oldLines[index] ?? '', beforeLine: index + 1, afterLine: index + 1 });
  }
  let oldIndex = 0;
  let newIndex = 0;
  while (oldIndex < oldMiddleLength && newIndex < newMiddleLength) {
    const oldText = oldLines[prefix + oldIndex] ?? '';
    const newText = newLines[prefix + newIndex] ?? '';
    if (oldText === newText) {
      lines.push({ kind: 'same', text: oldText, beforeLine: prefix + oldIndex + 1, afterLine: prefix + newIndex + 1 });
      oldIndex += 1;
      newIndex += 1;
    } else if ((table[(oldIndex + 1) * width + newIndex] ?? 0) >= (table[oldIndex * width + newIndex + 1] ?? 0)) {
      lines.push({ kind: 'removed', text: oldText, beforeLine: prefix + oldIndex + 1, afterLine: null });
      oldIndex += 1;
    } else {
      lines.push({ kind: 'added', text: newText, beforeLine: null, afterLine: prefix + newIndex + 1 });
      newIndex += 1;
    }
  }
  while (oldIndex < oldMiddleLength) {
    lines.push({ kind: 'removed', text: oldLines[prefix + oldIndex] ?? '', beforeLine: prefix + oldIndex + 1, afterLine: null });
    oldIndex += 1;
  }
  while (newIndex < newMiddleLength) {
    lines.push({ kind: 'added', text: newLines[prefix + newIndex] ?? '', beforeLine: null, afterLine: prefix + newIndex + 1 });
    newIndex += 1;
  }
  for (let offset = suffix; offset > 0; offset -= 1) {
    const beforeIndex = oldLines.length - offset;
    const afterIndex = newLines.length - offset;
    lines.push({ kind: 'same', text: oldLines[beforeIndex] ?? '', beforeLine: beforeIndex + 1, afterLine: afterIndex + 1 });
  }
  return { lines: lines.slice(0, MAX_RENDERED_DIFF_LINES), truncated: lines.length > MAX_RENDERED_DIFF_LINES };
}
