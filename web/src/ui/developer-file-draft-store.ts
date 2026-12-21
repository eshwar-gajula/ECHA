import { discardConfirmedDeveloperFileDraft, removeDeveloperFileDraft, updateDeveloperFileDraft,
  type DeveloperFileDraft, type DeveloperFileDrafts } from './developer-file-drafts';

export const developerFileDraftKey = (projectId: string, taskId: string, path: string) => JSON.stringify([projectId, taskId, path]);

/** Source stays in memory for the current unlocked session. */
export function createDeveloperFileDraftStore() {
  let drafts: DeveloperFileDrafts = {};
  const pending = new Map<string, DeveloperFileDraft>();
  const listeners = new Set<() => void>();
  function publish(next: DeveloperFileDrafts) {
    drafts = { ...next };
    for (const listener of listeners) listener();
  }
  return {
    subscribe: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
    snapshot: () => drafts,
    clear() { pending.clear(); publish({}); },
    edit(base: DeveloperFileDraft, text: string) {
      const draft = drafts[base.key] ?? base;
      const next = updateDeveloperFileDraft(drafts, { ...draft, text });
      if (next !== drafts) publish(next);
    },
    discard(key: string, text: string) {
      if (pending.has(key)) return;
      const next = discardConfirmedDeveloperFileDraft(drafts, key, text); if (next !== drafts) publish(next);
    },
    rebase(key: string, expected: DeveloperFileDraft, saved: { text: string; sha256: string }, merged: string): boolean {
      if (pending.has(key) || drafts[key] !== expected) return false;
      const next = updateDeveloperFileDraft(drafts, { ...expected, text: merged, originalText: saved.text, originalSha256: saved.sha256 });
      if (next !== drafts) publish(next);
      return true;
    },
    isSubmitting(key: string) { return pending.has(key); },
    begin(key: string): DeveloperFileDraft | undefined {
      const draft = drafts[key];
      if (!draft || pending.has(key)) return undefined;
      pending.set(key, draft); publish(drafts); return draft;
    },
    finish(key: string, submitted: DeveloperFileDraft, success: boolean) {
      if (pending.get(key) !== submitted) return;
      pending.delete(key);
      // An edit made while the request was in flight must remain available.
      publish(success && drafts[key] === submitted ? removeDeveloperFileDraft(drafts, key) : drafts);
    }
  };
}

export const developerFileDraftStore = createDeveloperFileDraftStore();
