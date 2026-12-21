import { useId } from 'react';

type Diagram = { title: string; nodes: Array<{ id: string; label: string }>; edges: Array<{ from: string; to: string; label?: string }> };

/** Render validated diagram data as an inert SVG with a complete textual alternative. */
export function DiagramView({ component }: { component: Diagram }) {
  const marker = 'diagram-arrow-' + useId().replace(/[^A-Za-z0-9_-]/g, '');
  const columns = Math.min(5, Math.ceil(Math.sqrt(component.nodes.length)));
  const rows = Math.ceil(component.nodes.length / columns);
  const width = Math.max(400, columns * 170 + 24), height = rows * 105 + 24;
  const boxWidth = Math.min(145, (width - 24) / columns - 18), boxHeight = 44;
  const positions = new Map(component.nodes.map((node, index) => [node.id, {
    x: 12 + (index % columns + .5) * (width - 24) / columns,
    y: 12 + (Math.floor(index / columns) + .5) * 105
  }]));
  const labels = new Map(component.nodes.map(node => [node.id, node.label]));
  return <section className="generative-ui-section"><h3>{component.title}</h3>
    <div className="generative-ui-chart-scroll" role="region" aria-label={`Scrollable diagram: ${component.title}`} tabIndex={0}>
      <svg viewBox={`0 0 ${width} ${height}`} style={{ minWidth: width }} role="img" aria-label={`Directed diagram: ${component.title}`}>
        <defs><marker id={marker} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
          <path d="M 0 0 L 10 5 L 0 10 z" fill="#526778" /></marker></defs>
        {component.edges.map((edge, index) => {
          const a = positions.get(edge.from), b = positions.get(edge.to);
          if (!a || !b || edge.from === edge.to) return null;
          const dx = b.x - a.x, dy = b.y - a.y;
          const factor = Math.min(dx ? boxWidth / 2 / Math.abs(dx) : Infinity, dy ? boxHeight / 2 / Math.abs(dy) : Infinity);
          const x1 = a.x + dx * factor, y1 = a.y + dy * factor, x2 = b.x - dx * factor, y2 = b.y - dy * factor;
          const reciprocal = component.edges.some(other => other.from === edge.to && other.to === edge.from);
          const length = Math.hypot(dx, dy), bend = reciprocal ? Math.min(34, length * .2) : 0;
          const cx = (x1 + x2) / 2 - dy / length * bend, cy = (y1 + y2) / 2 + dx / length * bend;
          const labelX = (x1 + 2 * cx + x2) / 4, labelY = (y1 + 2 * cy + y2) / 4;
          return <g key={index}><path d={`M ${x1} ${y1} Q ${cx} ${cy} ${x2} ${y2}`} fill="none" stroke="#526778" strokeWidth="2" markerEnd={`url(#${marker})`} />
            {edge.label && <text x={labelX} y={labelY - 5} textAnchor="middle" fontSize="11" fill="#314555" stroke="#fff" strokeWidth="3" paintOrder="stroke">
              {[...edge.label].length > 16 ? [...edge.label].slice(0, 15).join('') + '…' : edge.label}</text>}</g>;
        })}
        {component.nodes.map(node => {
          const point = positions.get(node.id)!;
          const chars = [...node.label];
          return <g key={node.id}><title>{node.label}</title>
            <rect x={point.x - boxWidth / 2} y={point.y - boxHeight / 2} width={boxWidth} height={boxHeight} rx="8" fill="#eaf2fb" stroke="#2463a6" />
            <text x={point.x} y={point.y + 4} textAnchor="middle" fontSize="12" fill="#17212b">{chars.length > 18 ? chars.slice(0, 17).join('') + '…' : node.label}</text>
          </g>;
        })}
      </svg>
    </div>
    <details><summary>Diagram connections and full labels</summary>
      <ol>{component.nodes.map(node => <li key={node.id}>{node.label}</li>)}</ol>
      {component.edges.length > 0 && <ul aria-label="Connections">{component.edges.map((edge, index) =>
        <li key={index}>{labels.get(edge.from)} to {labels.get(edge.to)}{edge.label && `, ${edge.label}`}</li>)}</ul>}
    </details>
  </section>;
}
