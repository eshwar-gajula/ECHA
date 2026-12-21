/** A status observation cannot establish whether an earlier ref update occurred. */
export function describeCommitObservation(candidate: string | undefined, status: {
  head: string | null; stagedEntries: number; conflicts: number; hiddenEntries: number;
}): string {
  if (!candidate || !status.head) return 'The candidate cannot be compared with the current HEAD. Inspect repository history and the index before retrying.';
  if (status.head !== candidate) return 'The candidate is not the current HEAD. It may have been created or superseded. Inspect repository history and the index before retrying.';
  if (status.stagedEntries || status.conflicts || status.hiddenEntries) {
    return 'The candidate is the current HEAD. The index or withheld changes need inspection before any further commit.';
  }
  return 'The candidate is the current HEAD and no staged changes or conflicts are reported. Inspect the working tree before continuing.';
}
