/** Parse a small declarative flowchart subset and generate fresh Mermaid syntax.
 * Untrusted source is never passed through to the Mermaid parser. */
export function safeFlowchartSource(source: string): string | null {
  if (source.length > 8_000 || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(source)) return null;
  const lines = source.trim().split(/\r?\n/u).map(line => line.trim()).filter(Boolean);
  if (lines.length < 2 || lines.length > 100) return null;
  const header = /^(?:flowchart|graph) (TD|TB|BT|LR|RL)$/u.exec(lines[0]!);
  if (!header) return null;
  const nodes = new Map<string, { id: string; name: string; shape?: string; label?: string }>();
  const output: string[] = [];
  let edges = 0;
  const labelPattern = /^[\p{L}\p{N} .,!?_+()-]{1,80}$/u;
  for (const raw of lines.slice(1)) {
    let line = raw.replace(/;$/u, '').trimEnd();
    if (!line) return null;
    const parts: string[] = [];
    while (line) {
      const match = /^([A-Za-z][A-Za-z0-9_]{0,39})(?:\[([^\[\]]+)\]|\{([^{}]+)\}|\(([^()]+)\))?/u.exec(line);
      if (!match) return null;
      const name = match[1]!, label = match[2] ?? match[3] ?? match[4];
      const shape = match[2] !== undefined ? '[]' : match[3] !== undefined ? '{}' : match[4] !== undefined ? '()' : undefined;
      if (label !== undefined && !labelPattern.test(label)) return null;
      let node = nodes.get(name);
      if (!node) { if (nodes.size >= 40) return null; node = { id: `n${nodes.size}`, name }; nodes.set(name, node); }
      if (label !== undefined) {
        if (node.label !== undefined && (node.label !== label || node.shape !== shape)) return null;
        node.label = label; node.shape = shape;
      }
      parts.push(node.id);
      line = line.slice(match[0].length).trimStart();
      if (!line) break;
      const edge = /^-->(?:\|([^|]+)\|)?/u.exec(line);
      if (!edge || (edge[1] !== undefined && !labelPattern.test(edge[1])) || ++edges > 60) return null;
      parts.push(edge[1] ? `-->|${edge[1]}|` : '-->');
      line = line.slice(edge[0].length).trimStart();
      if (!line) return null;
    }
    output.push(parts.join(' '));
  }
  const definitions = [...nodes.values()].map(node =>
    `${node.id}${node.shape?.[0] ?? '['}"${node.label ?? node.name}"${node.shape?.[1] ?? ']'}`);
  return [`flowchart ${header[1]}`, ...definitions, ...output].join('\n');
}
