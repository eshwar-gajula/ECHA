/** In-memory drafts survive workspace panel unmounts without persisting source to disk. */
export type NewFileDraft = Readonly<{ directory: string; name: string; content: string; submitting: boolean; error: string }>;
type Drafts = Readonly<Record<string, NewFileDraft>>;
export const MAX_NEW_FILE_DRAFTS = 32;
export const newFileDraftScope = (projectId: string, taskId: string) => JSON.stringify([projectId, taskId]);

export function createNewFileDraftStore() {
  let drafts: Drafts = {};
  const listeners = new Set<() => void>();
  function put(key: string, draft?: NewFileDraft) {
    const next = { ...drafts };
    if (draft) next[key] = draft; else delete next[key];
    drafts = next;
    for (const listener of listeners) listener();
  }
  return {
    subscribe: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
    snapshot: () => drafts,
    clear() { drafts = {}; for (const listener of listeners) listener(); },
    open(key: string, directory: string) {
      if (drafts[key] || Object.keys(drafts).length >= MAX_NEW_FILE_DRAFTS) return false;
      put(key, { directory, name: '', content: '', submitting: false, error: '' }); return true;
    },
    edit(key: string, changes: Partial<Pick<NewFileDraft, 'name' | 'content' | 'error'>>) {
      const draft = drafts[key];
      if (draft && !draft.submitting) put(key, { ...draft, ...changes });
    },
    discard(key: string) { if (drafts[key] && !drafts[key]!.submitting) put(key); },
    discardConfirmed(key: string, expected: NewFileDraft): boolean {
      if (drafts[key] !== expected || expected.submitting) return false;
      put(key); return true;
    },
    begin(key: string): NewFileDraft | undefined {
      const draft = drafts[key];
      if (!draft || draft.submitting) return undefined;
      const submitting = { ...draft, submitting: true, error: '' }; put(key, submitting); return submitting;
    },
    finish(key: string, submitted: NewFileDraft, error?: string) {
      if (drafts[key] !== submitted) return;
      put(key, error ? { ...submitted, submitting: false, error } : undefined);
    }
  };
}

export const developerNewFileDrafts = createNewFileDraftStore();

export function newFileDraftValid(draft: NewFileDraft): boolean {
  const name = draft.name.trim();
  return !!name && name !== '.' && name !== '..' && !name.includes('\\') && !/[/:\x00-\x1f\x7f]/u.test(name) &&
    new TextEncoder().encode(draft.content).byteLength <= 65_536;
}
