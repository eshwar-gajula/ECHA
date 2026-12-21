export type EditorLocation = { path: string; line: number; column: number; request: number };

/** A new request also reveals a match that is already open in the editor. */
export function nextEditorLocation(previous: EditorLocation | null, path: string, line: number, column = 1): EditorLocation | null {
  if (!path || !Number.isSafeInteger(line) || line < 1 || !Number.isSafeInteger(column) || column < 1) return null;
  return { path, line, column, request: (previous?.request ?? 0) + 1 };
}
