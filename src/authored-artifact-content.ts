import { validateArtifactChartData } from './artifact-chart.js';
import { validateArtifactDiagramData } from './artifact-diagram.js';

export type AuthoredArtifactKind = 'chart' | 'diagram';

/** Store the validated source data so the document remains editable and exportable. */
export function authoredArtifactMarkdown(kind: AuthoredArtifactKind, input: unknown): string {
  if (kind !== 'chart' && kind !== 'diagram') throw new Error('INVALID_AUTHORED_ARTIFACT');
  const data = kind === 'chart' ? validateArtifactChartData(input) : validateArtifactDiagramData(input);
  // Escape backticks inside JSON strings so user text cannot terminate the fence.
  const json = JSON.stringify(data, null, 2).replace(/`/gu, '\\u0060');
  return `# ${kind === 'chart' ? 'Chart' : 'Diagram'}\n\n\x60\x60\x60echa-${kind}+json\n${json}\n\x60\x60\x60\n`;
}
