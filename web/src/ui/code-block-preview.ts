/** Bound the visible preview as well as the accessibility tree for long code. */
export function codeBlockPreview(code: string): { text: string; lines: number; characters: number; collapsible: boolean } {
  const lines = code ? code.split('\n') : [];
  const collapsible = lines.length > 24 || code.length > 1200;
  const text = collapsible ? lines.slice(0, 24).join('\n').slice(0, 1200) : code;
  return { text, lines: lines.length, characters: code.length, collapsible };
}

/** An unfinished fence may be a streaming response. Leave it intact until closed. */
export function isClosedCodeFence(markdown: string, start: number | undefined, end: number | undefined): boolean {
  if (start === undefined || end === undefined || end <= start) return false;
  const lines = markdown.slice(start, end).split(/\r?\n/u);
  const opening = /^(`{3,}|~{3,})/u.exec(lines[0] ?? '')?.[1];
  const closing = /^\s*(`{3,}|~{3,})\s*$/u.exec(lines.at(-1) ?? '')?.[1];
  return Boolean(opening && closing && lines.length > 1 && opening[0] === closing[0] && closing.length >= opening.length);
}
