/** Deliberately small, local worksheet formula grammar. No names, strings,
 * external references, sheet references, volatile functions or implicit execution. */
export function safeWorksheetFormula(value: string, row: number, column: number): string | null {
  if (!value.startsWith('=') || value.length > 512) return null;
  const source = value.slice(1);
  let position = 0, tokens = 0;
  const whitespace = () => { while (/\s/u.test(source[position] ?? '') && position < source.length) position++; };
  const take = (pattern: RegExp): string | null => {
    whitespace();
    const match = pattern.exec(source.slice(position));
    if (!match || ++tokens > 128) return null;
    position += match[0].length;
    return match[0];
  };
  const literal = (text: string): boolean => {
    whitespace();
    if (!source.startsWith(text, position) || ++tokens > 128) return false;
    position += text.length;
    return true;
  };
  const reference = (): { row: number; column: number } | null => {
    const name = take(/^\$?[A-Za-z]{1,3}\$?[1-9][0-9]{0,3}(?![A-Za-z0-9_.])/u);
    if (!name) return null;
    const parts = /^\$?([A-Za-z]+)\$?([0-9]+)$/u.exec(name)!;
    let col = 0;
    for (const letter of parts[1]!.toUpperCase()) col = col * 26 + letter.charCodeAt(0) - 64;
    const refRow = Number(parts[2]);
    // Refer only to earlier cells. This also rules out circular references.
    if (col > 50 || refRow > 1001 || refRow > row || (refRow === row && col >= column + 1)) return null;
    return { row: refRow, column: col };
  };
  const atom = (depth: number): boolean => {
    if (depth > 16) return false;
    if (literal('+') || literal('-')) return atom(depth + 1);
    if (literal('(')) return expression(depth + 1) && literal(')');
    const start = position;
    if (take(/^(?:\d+(?:\.\d*)?|\.\d+)(?![A-Za-z0-9_.])/u)) return true;
    position = start;
    const fn = take(/^(?:SUM|AVERAGE|MIN|MAX|COUNT)(?=\s*\()/iu);
    if (fn) {
      if (!literal('(')) return false;
      do {
        const refStart = position;
        const first = reference();
        if (first && literal(':')) {
          const last = reference();
          if (!last || first.row > last.row || first.column > last.column) return false;
        } else {
          position = refStart;
          if (!expression(depth + 1)) return false;
        }
      } while (literal(','));
      return literal(')');
    }
    position = start;
    return reference() !== null;
  };
  const expression = (depth: number): boolean => {
    if (!atom(depth)) return false;
    while (true) {
      const start = position;
      if (!(literal('+') || literal('-') || literal('*') || literal('/') || literal('^'))) { position = start; break; }
      if (!atom(depth + 1)) return false;
    }
    return true;
  };
  if (!expression(0)) return null;
  whitespace();
  return position === source.length ? source : null;
}
