import { useCallback, useRef } from 'react';
import { useStore } from 'zustand';
import { createStore } from 'zustand/vanilla';

type HomeDraftState = {
  drafts: Record<string, string>;
  pending: Record<string, { kind: 'create' | 'start'; id: number }>;
  update: (projectId: string | null, value: string) => void;
  begin: (projectId: string | null, kind: 'create' | 'start') => number | null;
  finish: (projectId: string | null, id: number) => void;
  clearIfUnchanged: (projectId: string | null, submitted: string, id: number) => void;
  clear: () => void;
};

/** Quick-task drafts stay in the unlocked application instance and are isolated by project. */
export function createHomeTaskDraftStore() {
  let sequence = 0;
  return createStore<HomeDraftState>()((set, get) => ({
    drafts: {},
    pending: {},
    begin: (projectId, kind) => {
      if (!projectId || get().pending[projectId]) return null;
      const id = ++sequence;
      set(state => ({ pending: { ...state.pending, [projectId]: { kind, id } } }));
      return id;
    },
    finish: (projectId, id) => {
      if (!projectId || get().pending[projectId]?.id !== id) return;
      set(state => {
        const pending = { ...state.pending };
        delete pending[projectId];
        return { pending };
      });
    },
    update: (projectId, value) => {
      if (!projectId) return;
      set(state => {
        const drafts = { ...state.drafts };
        if (value) drafts[projectId] = value;
        else delete drafts[projectId];
        return { drafts };
      });
    },
    clearIfUnchanged: (projectId, submitted, id) => {
      if (!projectId || get().pending[projectId]?.id !== id) return;
      set(state => {
        if (state.drafts[projectId] !== submitted) return state;
        const drafts = { ...state.drafts };
        delete drafts[projectId];
        return { drafts };
      });
    },
    clear: () => set({ drafts: {}, pending: {} })
  }));
}

export function useHomeTaskDraft(projectId: string | null) {
  const storeRef = useRef<ReturnType<typeof createHomeTaskDraftStore> | null>(null);
  if (!storeRef.current) storeRef.current = createHomeTaskDraftStore();
  const store = storeRef.current;
  const draft = useStore(store, state => projectId ? state.drafts[projectId] ?? '' : '');
  const pending = useStore(store, state => projectId ? state.pending[projectId]?.kind ?? null : null);
  const update = useCallback((value: string) => store.getState().update(projectId, value), [store, projectId]);
  const confirm = useCallback((submitted: string, id: number) => store.getState().clearIfUnchanged(projectId, submitted, id), [store, projectId]);
  const begin = useCallback((kind: 'create' | 'start') => store.getState().begin(projectId, kind), [store, projectId]);
  const finish = useCallback((id: number) => store.getState().finish(projectId, id), [store, projectId]);
  const clear = useCallback(() => store.getState().clear(), [store]);
  return { draft, update, confirm, pending, begin, finish, clear };
}
