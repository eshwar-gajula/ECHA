export type ArtifactDiagramInput = {
  title: string;
  nodes: Array<{ id: string; label: string }>;
  edges: Array<{ from: string; to: string; label?: string }>;
};

export function initialArtifactDiagram(): ArtifactDiagramInput {
  return { title: '', nodes: [{ id: 'n1', label: '' }, { id: 'n2', label: '' }], edges: [] };
}

/** Validate user-authored data against the server renderer's limits. */
export function validateArtifactDiagram(diagram: ArtifactDiagramInput): { input: ArtifactDiagramInput | null; error: string | null } {
  const text = (value: string) => value.trim().length > 0 && [...value].length <= 80 &&
    !/[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069\ufffe\uffff\uD800-\uDFFF]/u.test(value);
  if (!text(diagram.title)) return { input: null, error: 'Enter a diagram title of up to 80 characters.' };
  if (diagram.nodes.length < 1 || diagram.nodes.length > 20 || diagram.nodes.some(node =>
    !/^[A-Za-z][A-Za-z0-9_-]{0,31}$/u.test(node.id) || !text(node.label)) ||
    new Set(diagram.nodes.map(node => node.id)).size !== diagram.nodes.length) {
    return { input: null, error: 'Provide 1–20 uniquely identified nodes with labels of up to 80 characters.' };
  }
  const ids = new Set(diagram.nodes.map(node => node.id));
  const pairs = new Set<string>();
  if (diagram.edges.length > 40) return { input: null, error: 'A diagram can have at most 40 connections.' };
  for (const edge of diagram.edges) {
    const pair = `${edge.from}:${edge.to}`;
    if (!ids.has(edge.from) || !ids.has(edge.to) || edge.from === edge.to || pairs.has(pair) ||
      (edge.label !== undefined && edge.label !== '' && !text(edge.label))) {
      return { input: null, error: 'Connections must join distinct existing nodes, be unique in each direction, and have labels of up to 80 characters.' };
    }
    pairs.add(pair);
  }
  return { input: { title: diagram.title.trim(), nodes: diagram.nodes.map(node => ({ id: node.id, label: node.label.trim() })),
    edges: diagram.edges.map(edge => ({ from: edge.from, to: edge.to, ...(edge.label?.trim() ? { label: edge.label.trim() } : {}) })) }, error: null };
}
