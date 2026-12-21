import { validateArtifactChartData } from './artifact-chart.js';
import { validateArtifactDiagramData } from './artifact-diagram.js';

export type AuthoredArtifactKind = 'chart' | 'diagram' | 'document';

export function authoredDocument(input: unknown): { title: string; content: string } {
  if (!input || typeof input !== 'object' || Array.isArray(input) ||
      Object.keys(input).some(key => key !== 'title' && key !== 'content')) throw new Error('INVALID_AUTHORED_ARTIFACT');
  const { title, content } = input as Record<string, unknown>;
  if (typeof title !== 'string' || !/^[\p{L}\p{N}][\p{L}\p{N} ._-]{0,59}$/u.test(title) || title !== title.trim() ||
      typeof content !== 'string' || !content.trim() || content.includes('\0') ||
      Buffer.byteLength(content, 'utf8') > 250_000 || Buffer.from(content, 'utf8').toString('utf8') !== content) {
    throw new Error('INVALID_AUTHORED_ARTIFACT');
  }
  return { title, content };
}

/** Store the validated source data so the document remains editable and exportable. */
export function authoredArtifactMarkdown(kind: AuthoredArtifactKind, input: unknown): string {
  if (kind === 'document') {
    const { title, content } = authoredDocument(input);
    return '# ' + title + '\n\n' + content;
  }
  if (kind !== 'chart' && kind !== 'diagram') throw new Error('INVALID_AUTHORED_ARTIFACT');
  const data = kind === 'chart' ? validateArtifactChartData(input) : validateArtifactDiagramData(input);
  // Escape backticks inside JSON strings so user text cannot terminate the fence.
  const json = JSON.stringify(data, null, 2).replace(/`/gu, '\\u0060');
  return `# ${kind === 'chart' ? 'Chart' : 'Diagram'}\n\n\x60\x60\x60echa-${kind}+json\n${json}\n\x60\x60\x60\n`;
}
