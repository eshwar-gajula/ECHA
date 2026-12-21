/** Search feedback belongs to a completed request, never an unsubmitted draft. */
export function KnowledgeSearchFeedback({ state, count }: { state: 'idle' | 'searching' | 'complete' | 'failed'; count: number }) {
  if (state === 'idle' || state === 'failed') return null;
  const message = state === 'searching' ? 'Searching indexed files…' : count === 0 ? 'No current matches.'
    : `${count} ${count === 1 ? 'matching file' : 'matching files'} found.`;
  return <p className="help-text" role="status">{message}</p>;
}
