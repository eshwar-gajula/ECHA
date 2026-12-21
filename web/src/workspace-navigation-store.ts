import { createStore } from 'zustand/vanilla';
import { useStore } from 'zustand';

export type PrimaryView = 'home' | 'activity' | 'tasks' | 'projects' | 'memory' | 'artifacts' | 'apps' | 'inbox' | 'agents' | 'chat' | 'developer' | 'settings';
const startupViews: readonly PrimaryView[] = ['home', 'activity', 'tasks', 'projects', 'memory', 'artifacts', 'apps', 'inbox', 'agents', 'chat', 'developer', 'settings'];

/** The desktop launcher may request a workspace view. This handoff carries no
 * project identity, credentials, commands, or authorization. */
export function startupWorkspaceView(search: string): PrimaryView {
  const params = new URLSearchParams(search);
  const views = params.getAll('view');
  if ([...params.keys()].some(key => key !== 'view') || views.length !== 1) return 'home';
  return startupViews.find(view => view === views[0]) ?? 'home';
}
type NavigationState = { primaryView: PrimaryView; setPrimaryView: (view: PrimaryView) => void };

/** One in-memory store per application instance. Project data and credentials never enter this store. */
export function createWorkspaceNavigationStore(initialView: PrimaryView = 'home') {
  return createStore<NavigationState>()(set => ({
    primaryView: initialView,
    setPrimaryView: primaryView => set({ primaryView })
  }));
}

export function useWorkspaceNavigation(store: ReturnType<typeof createWorkspaceNavigationStore>) {
  const primaryView = useStore(store, state => state.primaryView);
  const setPrimaryView = useStore(store, state => state.setPrimaryView);
  return { primaryView, setPrimaryView };
}
