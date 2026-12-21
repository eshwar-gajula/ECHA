export type RenameDiagnostic = { path: string; start: number | null; code: number; message: string };
type Edit = { path: string; start: number; length: number; newText: string };

/** Translate original diagnostic offsets through the exact rename edits.
 * Diagnostics inside replaced text cannot safely be treated as preexisting. */
export function countIntroducedRenameDiagnostics(before: readonly RenameDiagnostic[], after: readonly RenameDiagnostic[], edits: readonly Edit[]): number {
  const byPath = new Map<string, Edit[]>();
  for (const edit of edits) {
    const list = byPath.get(edit.path) ?? [];
    list.push(edit); byPath.set(edit.path, list);
  }
  for (const list of byPath.values()) list.sort((a, b) => a.start - b.start);
  const key = (d: RenameDiagnostic, start: number | null) => JSON.stringify([d.path, start, d.code, d.message]);
  const counts = new Map<string, number>();
  for (const diagnostic of before) {
    let start = diagnostic.start, shift = 0, replaced = false;
    if (start !== null) for (const edit of byPath.get(diagnostic.path) ?? []) {
      if (start < edit.start) break;
      if (start < edit.start + edit.length) { replaced = true; break; }
      shift += edit.newText.length - edit.length;
    }
    if (replaced) continue;
    if (start !== null) start += shift;
    const id = key(diagnostic, start); counts.set(id, (counts.get(id) ?? 0) + 1);
  }
  let introduced = 0;
  for (const diagnostic of after) {
    const id = key(diagnostic, diagnostic.start), count = counts.get(id) ?? 0;
    if (count) counts.set(id, count - 1); else introduced++;
  }
  return introduced;
}
