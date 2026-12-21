export type ArtifactDiagram = {
  title: string;
  nodes: Array<{ id: string; label: string }>;
  edges: Array<{ from: string; to: string; label?: string }>;
};

const WIDTH = 960, HEIGHT = 720;
const invalid = (): never => { throw new Error('ARTIFACT_DIAGRAM_INVALID'); };
const record = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);
function text(value: unknown): string {
  if (typeof value !== 'string' || !value.trim() || [...value].length > 80 ||
      /[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069\ufffe\uffff]/u.test(value) ||
      /[\uD800-\uDFFF]/u.test(value)) return invalid();
  return value;
}
function id(value: unknown): string {
  if (typeof value !== 'string' || !/^[A-Za-z][A-Za-z0-9_-]{0,31}$/u.test(value)) return invalid();
  return value;
}
function xml(value: string): string {
  return value.replace(/[&<>"']/gu, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[ch]!);
}
export function validateArtifactDiagramData(input: unknown): ArtifactDiagram {
  if (!record(input) || Object.keys(input).some(key => !['title', 'nodes', 'edges'].includes(key)) ||
      !Array.isArray(input.nodes) || input.nodes.length < 1 || input.nodes.length > 20 ||
      !Array.isArray(input.edges) || input.edges.length > 40) return invalid();
  const nodes = Array.from(input.nodes, node => {
    if (!record(node) || Object.keys(node).some(key => !['id', 'label'].includes(key))) return invalid();
    return { id: id(node.id), label: text(node.label) };
  });
  const ids = new Set(nodes.map(node => node.id));
  if (ids.size !== nodes.length) return invalid();
  const pairs = new Set<string>();
  const edges = Array.from(input.edges, edge => {
    if (!record(edge) || Object.keys(edge).some(key => !['from', 'to', 'label'].includes(key))) return invalid();
    const from = id(edge.from), to = id(edge.to), pair = from + ':' + to;
    if (from === to || !ids.has(from) || !ids.has(to) || pairs.has(pair)) return invalid();
    pairs.add(pair);
    return { from, to, ...(edge.label === undefined ? {} : { label: text(edge.label) }) };
  });
  return { title: text(input.title), nodes, edges };
}

/** Render a deterministic self-contained directed graph with no user-supplied markup. */
export function renderArtifactDiagram(input: unknown): { svg: string; width: number; height: number } {
  const diagram = validateArtifactDiagramData(input);
  const columns = Math.min(5, Math.ceil(Math.sqrt(diagram.nodes.length)));
  const rows = Math.ceil(diagram.nodes.length / columns);
  const cellWidth = 860 / columns, cellHeight = 570 / rows;
  const boxWidth = Math.min(170, cellWidth - 22), boxHeight = 54;
  const positions = new Map(diagram.nodes.map((node, index) => [node.id, {
    x: 50 + cellWidth * (index % columns + .5),
    y: 90 + cellHeight * (Math.floor(index / columns) + .5)
  }]));
  const n = (value: number) => String(Math.round(value * 100) / 100);
  const short = (value: string, max: number) => xml([...value].length > max ? [...value].slice(0, max - 1).join('') + '…' : value);
  const fit = (value: string, size: number, width: number) => {
    const estimate = [...value].reduce((sum, ch) => sum + (ch.codePointAt(0)! > 0x2fff ? size : size * .62), 0);
    return estimate > width ? ` textLength="${n(width)}" lengthAdjust="spacingAndGlyphs"` : '';
  };
  const pairs = new Set(diagram.edges.map(edge => edge.from + ':' + edge.to));
  const byId = new Map(diagram.nodes.map(node => [node.id, node.label]));
  const description = diagram.nodes.map(node => node.label).join(', ') + '. ' +
    diagram.edges.map(edge => `${byId.get(edge.from)} to ${byId.get(edge.to)}${edge.label ? ' (' + edge.label + ')' : ''}`).join('; ');
  const parts = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${HEIGHT}" viewBox="0 0 ${WIDTH} ${HEIGHT}" role="img" aria-labelledby="diagram-title diagram-desc">`,
    `<title id="diagram-title">${xml(diagram.title)}</title><desc id="diagram-desc">${xml(description)}</desc>`,
    '<defs><marker id="arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M 0 0 L 10 5 L 0 10 z" fill="#536779"/></marker></defs>',
    '<rect width="960" height="720" fill="#ffffff"/><g font-family="Arial, sans-serif">',
    `<text x="480" y="42" text-anchor="middle" font-size="22" font-weight="bold" fill="#17212b"${fit(diagram.title, 22, 820)}>${short(diagram.title, 70)}</text>`
  ];
  for (const edge of diagram.edges) {
    const a = positions.get(edge.from)!, b = positions.get(edge.to)!;
    const dx = b.x - a.x, dy = b.y - a.y;
    const factor = Math.min(dx === 0 ? Infinity : boxWidth / 2 / Math.abs(dx),
      dy === 0 ? Infinity : boxHeight / 2 / Math.abs(dy));
    const x1 = a.x + dx * factor, y1 = a.y + dy * factor;
    const x2 = b.x - dx * factor, y2 = b.y - dy * factor;
    const reciprocal = pairs.has(edge.to + ':' + edge.from);
    const length = Math.hypot(dx, dy);
    const bend = reciprocal ? Math.min(55, length * .18) : 0;
    const cx = (x1 + x2) / 2 - dy / length * bend, cy = (y1 + y2) / 2 + dx / length * bend;
    parts.push(reciprocal
      ? `<path d="M ${n(x1)} ${n(y1)} Q ${n(cx)} ${n(cy)} ${n(x2)} ${n(y2)}" fill="none" stroke="#536779" stroke-width="2" marker-end="url(#arrow)"/>`
      : `<line x1="${n(x1)}" y1="${n(y1)}" x2="${n(x2)}" y2="${n(y2)}" stroke="#536779" stroke-width="2" marker-end="url(#arrow)"/>`);
    if (edge.label) {
      const labelX = reciprocal ? (x1 + 2 * cx + x2) / 4 : cx;
      const labelY = reciprocal ? (y1 + 2 * cy + y2) / 4 : cy;
      parts.push(`<text x="${n(labelX)}" y="${n(labelY - 5)}" font-size="12" text-anchor="middle" fill="#314555" stroke="#fff" stroke-width="3" paint-order="stroke"${fit(edge.label, 12, 110)}>${short(edge.label, 18)}</text>`);
    }
  }
  for (const node of diagram.nodes) {
    const p = positions.get(node.id)!;
    parts.push(`<g><title>${xml(node.label)}</title><rect x="${n(p.x - boxWidth / 2)}" y="${n(p.y - boxHeight / 2)}" width="${n(boxWidth)}" height="${boxHeight}" rx="9" fill="#eaf2fb" stroke="#2463a6" stroke-width="2"/>`,
      `<text x="${n(p.x)}" y="${n(p.y + 5)}" text-anchor="middle" font-size="14" fill="#17212b"${fit(node.label, 14, boxWidth - 14)}>${short(node.label, Math.floor(boxWidth / 8))}</text></g>`);
  }
  parts.push('</g></svg>');
  return { svg: parts.join(''), width: WIDTH, height: HEIGHT };
}
