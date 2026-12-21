export type TaskReviewDrafts = Readonly<Record<string, string>>;

/** Include the project even when task identifiers are globally unique. */
export function taskReviewDraftKey(projectId: string, taskId: string): string {
  return JSON.stringify([projectId, taskId]);
}

export function updateTaskReviewDraft(drafts: TaskReviewDrafts, key: string, text: string): TaskReviewDrafts {
  if (text) return { ...drafts, [key]: text };
  if (!(key in drafts)) return drafts;
  const next = { ...drafts };
  delete next[key];
  return next;
}

/** A completed request must never erase a newer edit made while it was in flight. */
export function clearSubmittedTaskReview(drafts: TaskReviewDrafts, key: string, submitted: string): TaskReviewDrafts {
  return drafts[key] === submitted ? updateTaskReviewDraft(drafts, key, '') : drafts;
}
