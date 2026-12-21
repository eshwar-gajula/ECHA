import type { ArtifactChartInput } from './artifact-chart-validation';
import type { ArtifactDiagramInput } from './artifact-diagram-validation';

/** Text alternatives use the same validated data that produced the preview. */
export function ArtifactChartData({ chart }: { chart: ArtifactChartInput }) {
  return <details className="w-full min-w-0 rounded-lg border border-border p-3">
    <summary className="cursor-pointer font-medium">Chart data table</summary>
    <div className="mt-3 overflow-x-auto" tabIndex={0} aria-label="Scrollable chart data">
      <table className="w-full border-collapse text-left text-sm">
        <caption className="mb-2 text-left font-semibold">{chart.title} · {chart.type} chart data</caption>
        <thead><tr><th scope="col" className="border-b border-border p-2">Category</th>
          {chart.series.map((series, index) => <th key={index} scope="col" className="border-b border-border p-2">{series.name}</th>)}
        </tr></thead>
        <tbody>{chart.labels.map((label, index) => <tr key={index}>
          <th scope="row" className="border-b border-border p-2 font-medium">{label}</th>
          {chart.series.map((series, seriesIndex) => <td key={seriesIndex} className="border-b border-border p-2">{series.values[index]}</td>)}
        </tr>)}</tbody>
      </table>
    </div>
  </details>;
}

export function ArtifactDiagramData({ diagram }: { diagram: ArtifactDiagramInput }) {
  const names = new Map(diagram.nodes.map(node => [node.id, node.label]));
  // Include IDs to distinguish nodes with identical labels.
  const name = (id: string) => `${names.get(id) ?? 'Unknown node'} (${id})`;
  return <details className="w-full min-w-0 rounded-lg border border-border p-3">
    <summary className="cursor-pointer font-medium">Diagram text description</summary>
    <section aria-label={`${diagram.title} nodes`} className="mt-3">
      <h3 className="font-semibold">Nodes</h3>
      <ul className="list-disc pl-5">{diagram.nodes.map(node => <li key={node.id}>{name(node.id)}</li>)}</ul>
    </section>
    <section aria-label={`${diagram.title} directed connections`} className="mt-3">
      <h3 className="font-semibold">Directed connections</h3>
      {diagram.edges.length ? <ol className="list-decimal pl-5">{diagram.edges.map((edge, index) =>
        <li key={index}>{name(edge.from)} to {name(edge.to)}{edge.label ? ` · ${edge.label}` : ''}</li>)}</ol>
        : <p>No directed connections.</p>}
    </section>
  </details>;
}
