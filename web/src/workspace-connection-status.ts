export type WorkspaceConnectionStatus = 'connecting' | 'connected' | 'offline';

/** The sidebar describes the authenticated gateway query, independently of agent activity. */
export function workspaceConnectionStatus(query: { isSuccess: boolean; isError: boolean; isFetching: boolean }): WorkspaceConnectionStatus {
  if (query.isError) return 'offline';
  if (query.isSuccess) return 'connected';
  return query.isFetching ? 'connecting' : 'offline';
}

export const workspaceConnectionLabels: Record<WorkspaceConnectionStatus, string> = {
  connecting: 'Connecting', connected: 'Connected', offline: 'Offline'
};
