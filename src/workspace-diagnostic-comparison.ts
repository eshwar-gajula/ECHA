import type { SourceDiagnostic } from './workspace-validation.js';

/** Match only diagnostics on unchanged lines. A bounded LCS handles insertions
 * and deletions; large edits retain only the common prefix and suffix. */
function unchangedLines(before: string, after: string): Map<number, number> {
  const a = before.split(/\r?\n/u), b = after.split(/\r?\n/u);
  const matches = new Map<number, number>();
  let prefix = 0, suffix = 0;
  while (prefix < a.length && prefix < b.length && a[prefix] === b[prefix]) {
    matches.set(prefix + 1, prefix + 1); prefix++;
  }
  while (suffix < a.length - prefix && suffix < b.length - prefix && a[a.length - 1 - suffix] === b[b.length - 1 - suffix]) {
    matches.set(a.length - suffix, b.length - suffix); suffix++;
  }
  const n = a.length - prefix - suffix, m = b.length - prefix - suffix;
  if (n > 1000 || m > 1000) return matches;
  const width = m + 1, table = new Uint16Array((n + 1) * width);
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) {
    table[i * width + j] = a[prefix + i] === b[prefix + j] ? 1 + table[(i + 1) * width + j + 1]! :
      Math.max(table[(i + 1) * width + j]!, table[i * width + j + 1]!);
  }
  let i = 0, j = 0;
  while (i < n && j < m) {
    if (a[prefix + i] === b[prefix + j]) { matches.set(prefix + i + 1, prefix + j + 1); i++; j++; }
    else if (table[(i + 1) * width + j]! >= table[i * width + j + 1]!) i++;
    else j++;
  }
  return matches;
}

/** Compare error occurrences by location after translating unchanged lines.
 * Changed lines cannot inherit a baseline error, even with identical messages. */
export function introducedWorkspaceErrors(baseline: readonly SourceDiagnostic[], result: readonly SourceDiagnostic[],
  path: string, before: string, after: string): SourceDiagnostic[] {
  const lineMap = unchangedLines(before, after);
  const key = (d: SourceDiagnostic, line: number | null) => JSON.stringify([d.path, line, d.column, d.code, d.message]);
  const counts = new Map<string, number>();
  for (const d of baseline) {
    if (d.severity !== 'error') continue;
    let line = d.line;
    if (d.path === path) {
      if (line === null) { if (before !== after) continue; }
      else { const mapped = lineMap.get(line); if (mapped === undefined) continue; line = mapped; }
    }
    const id = key(d, line); counts.set(id, (counts.get(id) ?? 0) + 1);
  }
  const introduced: SourceDiagnostic[] = [];
  for (const d of result) {
    if (d.severity !== 'error') continue;
    const id = key(d, d.line), count = counts.get(id) ?? 0;
    if (count) counts.set(id, count - 1); else introduced.push(d);
  }
  return introduced;
}
