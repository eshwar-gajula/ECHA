import type { BrowserRuntimeStatus, createApi, PluginCatalogEntry, PluginPermission, Privacy, ProjectPlugin } from '../api';
import { Button } from './button';
import { PluginDirectory } from './plugin-directory';
import { GitHubConnectorPanel } from './github-connector-panel';
import { CalendarConnectorPanel } from './calendar-connector-panel';
import { McpContentPanel } from './mcp-content-panel';
import { PluginImportPanel } from './plugin-import-panel';

export type AppsWorkspaceProps = {
  projectId: string | null;
  client: ReturnType<typeof createApi> | null;
  privacy?: Privacy;
  catalog: readonly PluginCatalogEntry[];
  plugins: readonly ProjectPlugin[];
  loading?: boolean;
  error?: string | null;
  browserStatus?: BrowserRuntimeStatus | null;
  browserLoading?: boolean;
  browserError?: string | null;
  busy?: boolean;
  enableTargetId?: string | null;
  onInstall: (pluginId: string) => void;
  onBeginEnable: (plugin: ProjectPlugin) => void;
  onCancelEnable: (pluginId: string) => void;
  onConfirmEnable: (plugin: ProjectPlugin, permissions: PluginPermission[]) => void;
  onPluginAction: (plugin: ProjectPlugin, action: 'disable' | 'revoke' | 'uninstall') => void;
  onUpdate: (plugin: ProjectPlugin, version: string) => void;
  onOpenTasks?: () => void;
  onRefresh?: () => void;
};

export function AppsWorkspace({ projectId, client, privacy = 'local-only', catalog, plugins, loading = false, error = null, busy = false,
  browserStatus = null, browserLoading = false, browserError = null, enableTargetId, onInstall, onBeginEnable, onCancelEnable,
  onConfirmEnable, onPluginAction, onUpdate, onOpenTasks, onRefresh }: AppsWorkspaceProps) {



  return <section className="apps-workspace" aria-labelledby="apps-workspace-title">
    <header className="apps-workspace-header"><div><p className="apps-eyebrow">PROJECT CONNECTIONS</p><h1 id="apps-workspace-title">Connected apps</h1>
      <p>See which local tools are ready and manage project-scoped ECHA plugins.</p></div>
      {onRefresh && <Button variant="outline" onClick={onRefresh} disabled={!projectId || loading}>Refresh</Button>}</header>
    <p className="apps-boundary-note"><strong>Access is scoped to the selected project.</strong> Plugin code is declarative. Enabled plugins can use only the MCP read tools or skill instructions you explicitly grant. External connectors require separate consent.</p>
    {!projectId && <p className="apps-empty" role="status">Choose a project to view its connected apps.</p>}
    {projectId && <nav className="apps-quick-nav" aria-label="Connected app sections">
      <span>Jump to</span>
      <a href="#local-browser-title">Local browser</a>
      <a href="#github-connector-title">GitHub</a>
      <a href="#calendar-connector-title">Google Calendar</a>
      <a href="#mcp-content-title">MCP content</a>
      {!loading && <a href="#plugin-directory-title">Plugin directory</a>}
      {!loading && client && <a href="#plugin-import-title">Import plugin</a>}
    </nav>}
    {error && <p className="apps-error" role="alert">{error}</p>}
    {loading && <p className="apps-empty" role="status">Loading project connections…</p>}

    {projectId && <section className="apps-section" aria-labelledby="local-browser-title">
      <div className="apps-section-heading"><div><p className="apps-eyebrow">THIS DEVICE</p><h2 id="local-browser-title" tabIndex={-1}>Local browser</h2></div>
        <span className={`app-status ${browserLoading ? 'checking' : browserStatus?.available ? 'enabled' : 'disabled'}`} role="status">
          {browserLoading ? 'Checking' : browserError ? 'Status unavailable' : browserStatus?.available ? 'Available' : 'Not available'}
        </span>
      </div>
      <article className="browser-connection-card">
        <div className="browser-connection-copy">
          <h3>Chrome or Edge on this device</h3>
          {browserLoading && <p aria-live="polite">Checking whether ECHA can open an isolated local browser…</p>}
          {!browserLoading && browserError && <p role="alert">ECHA could not check local browser availability. Refresh to try again.</p>}
          {!browserLoading && !browserError && browserStatus?.available === false && <p>ECHA did not find a supported local browser at startup. Install Chrome or Edge, or configure ECHA_BROWSER_PATH, then restart ECHA.</p>}
          {!browserLoading && !browserError && browserStatus?.available === true && <p>Available for a task you choose. ECHA opens a fresh isolated session and only visits the exact local page you enter.</p>}
          {!browserLoading && !browserError && !browserStatus && <p>Local browser status has not been loaded yet.</p>}
        </div>
        <dl className="browser-connection-boundaries">
          <div><dt>Permission</dt><dd>Granted for one task only</dd></div>
          <div><dt>Website scope</dt><dd>Local loopback pages</dd></div>
          <div><dt>Session</dt><dd>Closes when the task ends</dd></div>
        </dl>
        <p className="browser-connection-note">Page reading is available during that task. Link navigation, form submissions, uploads and downloads require separate one-time review. Local downloads are limited to 512 KiB and offered through a short-lived save handoff. Cancel a running task in Tasks to close its browser session early.</p>
        {onOpenTasks && <Button variant="outline" onClick={onOpenTasks}>Open Tasks</Button>}
      </article>
    </section>}

    {projectId && <GitHubConnectorPanel projectId={projectId} client={client} />}
    {projectId && <CalendarConnectorPanel projectId={projectId} client={client} />}
    {projectId && <McpContentPanel projectId={projectId} client={client} privacy={privacy} />}
    {projectId && !loading && <PluginDirectory key={projectId} projectId={projectId} client={client} catalog={catalog} plugins={plugins}
      busy={busy} enableTargetId={enableTargetId} onInstall={onInstall} onBeginEnable={onBeginEnable} onCancelEnable={onCancelEnable}
      onConfirmEnable={onConfirmEnable} onPluginAction={onPluginAction} onUpdate={onUpdate} />}
    {projectId && !loading && client && <PluginImportPanel key={projectId} projectId={projectId} client={client} plugins={plugins} />}
  </section>;
}
