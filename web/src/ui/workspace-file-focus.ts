export type WorkspaceFileFocus =
  | { kind: 'directory'; path: string; returnTo?: string }
  | { kind: 'file'; path: string };

/** Wait for the requested result, including errors, before moving keyboard focus. */
export function workspaceFileFocusReady(intent: WorkspaceFileFocus, result: {
  directory: string; directoryPath?: string; directoryError: boolean;
  selectedPath: string | null; filePath?: string; fileError: boolean;
}): boolean {
  if (intent.kind === 'directory') return intent.path === result.directory &&
    (result.directoryPath === intent.path || result.directoryError);
  return intent.path === result.selectedPath && (result.filePath === intent.path || result.fileError);
}

/** Do not steal focus if the user moved to another control while a request was pending. */
export function mayRestoreWorkspaceFocus(origin: HTMLElement, active: Element | null, body: HTMLElement): boolean {
  return active === origin || active === body || active === null || (!origin.isConnected && !active.isConnected);
}
