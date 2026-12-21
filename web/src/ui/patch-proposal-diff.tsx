import React from 'react';
import { diffArtifactLines } from './artifact-diff';

/** Review exact proposal contents without loading the editor or executing source. */
export function PatchProposalDiff({ path, operation, original, proposed }: {
  path: string; operation: 'create' | 'replace'; original: string; proposed: string;
}) {
  const diff = React.useMemo(() => operation === 'replace' ? diffArtifactLines(original, proposed) : null, [operation, original, proposed]);
  const lineEndingsDiffer = original !== proposed && original.replace(/\r\n/gu, '\n') === proposed.replace(/\r\n/gu, '\n');
  return <section aria-label={`Proposed change comparison for ${path}`}>
    {operation === 'create' ? <p className="help-text">This file does not exist yet. Proposed contents follow.</p> : <>
      <p className="help-text">Review the added and removed lines before approving.</p>
      {lineEndingsDiffer && <p role="status">Only line endings differ. Inspect the full contents below.</p>}
      {diff?.truncated ? <p role="status">This comparison is too large to display completely. Review the full contents below.</p>
        : diff && <ol className="artifacts-diff-list" aria-label="Proposed line differences">
          {diff.lines.map((line, index) => <li key={index} className={`diff-${line.kind}`}>
            <span className="diff-kind">{line.kind === 'added' ? `+ Added ${line.afterLine}` : line.kind === 'removed' ? `− Removed ${line.beforeLine}` : `Unchanged ${line.afterLine}`}</span>
            <code>{line.text || ' '}</code>
          </li>)}
        </ol>}
    </>}
    {operation === 'create' ? <pre className="patch-preview" aria-label="Proposed contents">{proposed}</pre> :
      <details open={diff?.truncated || lineEndingsDiffer || undefined}>
        <summary>Full original and proposed contents</summary>
        <p className="help-text">Original contents</p><pre className="patch-preview" aria-label="Original contents">{original}</pre>
        <p className="help-text">Proposed contents</p><pre className="patch-preview" aria-label="Proposed contents">{proposed}</pre>
      </details>}
  </section>;
}
