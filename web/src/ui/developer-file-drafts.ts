export type DeveloperFileDraft = { key: string; path: string; text: string; originalText: string; originalSha256: string };
export type DeveloperFileDrafts = Readonly<Record<string, DeveloperFileDraft>>;
export const MAX_DEVELOPER_FILE_DRAFTS = 32;

/** Keep dirty files only. Never evict an unsaved draft to make room for another. */
export function updateDeveloperFileDraft(drafts: DeveloperFileDrafts, draft: DeveloperFileDraft): DeveloperFileDrafts {
  if (draft.text === draft.originalText) return removeDeveloperFileDraft(drafts, draft.key);
  if (!drafts[draft.key] && Object.keys(drafts).length >= MAX_DEVELOPER_FILE_DRAFTS) return drafts;
  return { ...drafts, [draft.key]: draft };
}

export function removeDeveloperFileDraft(drafts: DeveloperFileDrafts, key: string): DeveloperFileDrafts {
  if (!drafts[key]) return drafts;
  const next = { ...drafts }; delete next[key]; return next;
}

/** A confirmation only authorizes discarding the exact draft shown to the user. */
export function discardConfirmedDeveloperFileDraft(drafts: DeveloperFileDrafts, key: string, confirmedText: string): DeveloperFileDrafts {
  return drafts[key]?.text === confirmedText ? removeDeveloperFileDraft(drafts, key) : drafts;
}
