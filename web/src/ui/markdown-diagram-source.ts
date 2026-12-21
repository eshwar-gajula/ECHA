const MAX_DIAGRAM_BYTES = 32_768;
const record = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);
const text = (value: unknown): value is string => typeof value === 'string' && !!value.trim() && [...value].length <= 80 &&
  !/[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069\ufffe\uffff\uD800-\uDFFF]/u.test(value);
const id = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z][A-Za-z0-9_-]{0,31}$/u.test(value);

/** Convert a validated authored diagram fence into an interactive UI document. */
export function markdownDiagramDocument(source: string): string | null {
  if (typeof source !== 'string' || new TextEncoder().encode(source).byteLength > MAX_DIAGRAM_BYTES) return null;
  let value: unknown;
  try { value = JSON.parse(source); } catch { return null; }
  if (!record(value) || Object.keys(value).some(key => !['title', 'nodes', 'edges'].includes(key)) || !text(value.title) ||
      !Array.isArray(value.nodes) || value.nodes.length < 1 || value.nodes.length > 20 ||
      !Array.isArray(value.edges) || value.edges.length > 40) return null;
  const ids = new Set<string>();
  for (const node of value.nodes) {
    if (!record(node) || Object.keys(node).some(key => !['id', 'label'].includes(key)) ||
        !id(node.id) || !text(node.label) || ids.has(node.id)) return null;
    ids.add(node.id);
  }
  const pairs = new Set<string>();
  for (const edge of value.edges) {
    if (!record(edge) || Object.keys(edge).some(key => !['from', 'to', 'label'].includes(key)) ||
        !id(edge.from) || !id(edge.to) || edge.from === edge.to || !ids.has(edge.from) || !ids.has(edge.to) ||
        (edge.label !== undefined && !text(edge.label))) return null;
    const pair = edge.from + ':' + edge.to;
    if (pairs.has(pair)) return null;
    pairs.add(pair);
  }
  const document = JSON.stringify({ schemaVersion: 1, components: [{ type: 'diagram', id: 'diagram',
    title: value.title, nodes: value.nodes, edges: value.edges }] });
  return new TextEncoder().encode(document).byteLength <= MAX_DIAGRAM_BYTES ? document : null;
}
