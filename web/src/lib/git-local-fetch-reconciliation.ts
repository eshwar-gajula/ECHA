export type LocalFetchObservation = { targetRef: string; sourceHead: string; previous: string | null };

/** A fresh preview reports the currently tracked value, not who updated it. */
export function describeLocalFetchObservation(reviewed: LocalFetchObservation, current: LocalFetchObservation): string {
  if (current.targetRef !== reviewed.targetRef) return 'The workspace now targets a different tracking ref. Inspect the original ref before retrying.';
  if (current.previous === reviewed.sourceHead) return 'The tracking ref currently matches the reviewed source commit. This does not establish which operation updated it.';
  if (current.previous === reviewed.previous) return 'The tracking ref still has its previous value. Inspect the repository before preparing another fetch.';
  return 'The tracking ref has another value. Inspect the repository before preparing another fetch.';
}
