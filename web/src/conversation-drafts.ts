import { useCallback, useEffect, useRef } from 'react';
import { useStore } from 'zustand';
import { createStore } from 'zustand/vanilla';

type DraftUpdate = string | ((current: string) => string);
type DraftState = {
  drafts: Record<string, string>;
  update: (key: string | null, value: DraftUpdate) => void;
  move: (from: string | null, to: string | null) => void;
  moveSnapshot: (from: string | null, to: string | null, snapshot: string) => void;
  clearIfUnchanged: (key: string | null, snapshot: string) => void;
  clear: () => void;
};

/** Drafts are held in memory for the current unlocked application instance only. */
export function conversationDraftKey(projectId: string | null, conversationId: string | null): string | null {
  return projectId ? JSON.stringify([projectId, conversationId]) : null;
}

export function createConversationDraftStore() {
  return createStore<DraftState>()((set) => ({
    drafts: {},
    update: (key, value) => {
      if (!key) return;
      set(state => {
        const next = typeof value === 'function' ? value(state.drafts[key] ?? '') : value;
        const drafts = { ...state.drafts };
        if (next) drafts[key] = next;
        else delete drafts[key];
        return { drafts };
      });
    },
    move: (from, to) => {
      if (!from || !to || from === to) return;
      set(state => {
        const draft = state.drafts[from];
        if (!draft) return state;
        const drafts = { ...state.drafts };
        // A newly created conversation should not normally have a draft already.
        // Preserve it if it does, so an asynchronous create cannot overwrite edits.
        if (drafts[to]) return state;
        drafts[to] = draft;
        delete drafts[from];
        return { drafts };
      });
    },
    moveSnapshot: (from, to, snapshot) => {
      if (!from || !to || from === to || !snapshot) return;
      set(state => {
        if (state.drafts[to]) return state;
        const drafts = { ...state.drafts, [to]: snapshot };
        // The source may have been edited while the conversation was created.
        if (drafts[from] === snapshot) delete drafts[from];
        return { drafts };
      });
    },
    clearIfUnchanged: (key, snapshot) => {
      if (!key) return;
      set(state => {
        if (state.drafts[key] !== snapshot) return state;
        const drafts = { ...state.drafts };
        delete drafts[key];
        return { drafts };
      });
    },
    clear: () => set({ drafts: {} })
  }));
}

export function useConversationDraft(projectId: string | null, conversationId: string | null, temporary = false) {
  const storeRef = useRef<ReturnType<typeof createConversationDraftStore> | null>(null);
  if (!storeRef.current) storeRef.current = createConversationDraftStore();
  const store = storeRef.current;
  const key = conversationDraftKey(projectId, conversationId);
  const draft = useStore(store, state => key ? state.drafts[key] ?? '' : '');
  // Temporary conversations leave no draft behind when their workspace is closed.
  useEffect(() => () => {
    if (temporary) store.getState().update(key, '');
  }, [store, key, temporary]);
  const setDraft = useCallback((value: DraftUpdate) => store.getState().update(key, value), [store, key]);
  const moveDraftToConversation = useCallback((id: string) =>
    store.getState().move(key, conversationDraftKey(projectId, id)), [store, key, projectId]);
  const clearConversationDraft = useCallback((id: string) =>
    store.getState().update(conversationDraftKey(projectId, id), ''), [store, projectId]);
  const moveDraftSnapshotToConversation = useCallback((id: string, snapshot: string) =>
    store.getState().moveSnapshot(key, conversationDraftKey(projectId, id), snapshot), [store, key, projectId]);
  const clearConversationDraftIfUnchanged = useCallback((id: string, snapshot: string) =>
    store.getState().clearIfUnchanged(conversationDraftKey(projectId, id), snapshot), [store, projectId]);
  const clearDrafts = useCallback(() => store.getState().clear(), [store]);
  return { draft, setDraft, moveDraftToConversation, moveDraftSnapshotToConversation, clearConversationDraft, clearConversationDraftIfUnchanged, clearDrafts };
}
