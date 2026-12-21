import { useQuery } from '@tanstack/react-query';
import { useId, useMemo, useState } from 'react';
import type { createApi, PluginCatalogEntry, PluginPermission, ProjectPlugin } from '../api';
import { Button } from './button';
import { PluginScopeConfirmation } from './plugin-scope-confirmation';
import { PluginSettings } from './plugin-settings';
import { buildPluginDirectory, categoryLabels, filterPluginDirectory, readPluginHistory, recommendPlugins,
  type DirectoryEntry, type PluginAvailability, type PluginCategory } from './plugin-directory-model';

export type PluginDirectoryProps = {
  projectId: string;
  client: ReturnType<typeof createApi> | null;
  catalog: readonly PluginCatalogEntry[];
  plugins: readonly ProjectPlugin[];
  busy?: boolean;
  enableTargetId?: string | null;
  onInstall: (pluginId: string) => void;
  onBeginEnable: (plugin: ProjectPlugin) => void;
  onCancelEnable: (pluginId: string) => void;
  onConfirmEnable: (plugin: ProjectPlugin, permissions: PluginPermission[]) => void;
  onPluginAction: (plugin: ProjectPlugin, action: 'disable' | 'revoke' | 'uninstall') => void;
  onUpdate: (plugin: ProjectPlugin, version: string) => void;
};

function ExportPlugin({ client, projectId, plugin }: {
  client: ReturnType<typeof createApi>; projectId: string; plugin: ProjectPlugin;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function download() {
    setBusy(true); setError('');
    try {
      const result = await client.exportPlugin(projectId, plugin.id);
      if (result.manifest.id !== plugin.id || result.sha256 !== plugin.manifestSha256) {
        setError('The plugin changed. Refresh the directory before exporting.'); return;
      }
      const url = URL.createObjectURL(new Blob([JSON.stringify(result.manifest, null, 2) + '\n'], { type: 'application/json' }));
      const link = document.createElement('a');
      try {
        link.href = url; link.download = `${plugin.id}-${plugin.version}.json`;
        document.body.append(link); link.click();
      } finally { link.remove(); window.setTimeout(() => URL.revokeObjectURL(url), 1000); }
    } catch { setError('The plugin could not be exported. Refresh the directory and try again.'); }
    finally { setBusy(false); }
  }
  return <div><Button variant="outline" disabled={busy} onClick={() => void download()}>{busy ? 'Preparing export…' : 'Export manifest'}</Button>
    {error && <p role="alert">{error}</p>}</div>;
}

function PluginHistory({ client, projectId, pluginId, revision }: {
  client: ReturnType<typeof createApi>;
  projectId: string;
  pluginId: string;
  revision: string;
}) {
  const [open, setOpen] = useState(false);
  const history = useQuery({
    queryKey: ['plugin-directory-history', projectId, pluginId, revision], enabled: open, staleTime: 0,
    queryFn: ({ signal }) => readPluginHistory(client, projectId, pluginId, signal)
  });
  return <details onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>Project activity history</summary>
    {open && history.isPending && <p role="status">Loading plugin activity…</p>}
    {open && history.isError && <p role="alert">Could not load plugin activity. <button type="button" onClick={() => void history.refetch()}>Retry</button></p>}
    {open && history.data && <>
      {history.data.entries.length ? <ol className="plugin-directory-history">{history.data.entries.map(entry => <li key={entry.sequence}>
        <span>{entry.action}</span> <time dateTime={entry.createdAt}>{new Date(entry.createdAt).toLocaleString()}</time>
      </li>)}</ol> : <p>No matching plugin events were found in the scanned project history.</p>}
      {history.data.truncated && <p>Only the most recent 500 project events were scanned.</p>}
    </>}
  </details>;
}

function DirectoryCard({ entry, ...props }: PluginDirectoryProps & { entry: DirectoryEntry }) {
  const [confirmUninstall, setConfirmUninstall] = useState(false);
  const plugin = entry.installed;
  const item = plugin ?? entry.catalog!;
  const latestVersion = entry.catalog?.versions.at(-1);
  const installedVersionIndex = plugin && entry.catalog ? entry.catalog.versions.indexOf(plugin.version) : -1;
  const canUpdate = Boolean(plugin && plugin.status !== 'revoked' && entry.catalog && installedVersionIndex >= 0 &&
    entry.catalog.versions.length - 1 > installedVersionIndex);
  return <li><article className="app-card">
    <header>
      <div className="app-card-icon" aria-hidden="true">{item.name.slice(0, 1).toUpperCase()}</div>
      <div className="app-card-title"><h3>{item.name}</h3><span>{item.publisher} · v{plugin?.version ?? latestVersion ?? 'unavailable'}</span></div>
      <span className={`app-status ${plugin?.status ?? ''}`}>{plugin?.status ?? 'Available'}</span>
    </header>
    <p>{item.description}</p>
    <p className="app-safety-note">{entry.categories.map(category => categoryLabels[category]).join(' · ')} · Declarative plugin</p>
    <details>
      <summary>Plugin details and access</summary>
      <dl className="app-access-summary">
        <div><dt>Access requested</dt><dd>{item.permissions.join(', ') || 'None'}</dd></div>
        {plugin && <><div><dt>Access granted</dt><dd>{plugin.grantedPermissions.join(', ') || 'None'}</dd></div>
          <div><dt>Declared skills</dt><dd>{plugin.skills.length}</dd></div><div><dt>MCP tools</dt><dd>{plugin.mcpTools.length}</dd></div></>}
      </dl>
      {plugin && <p className="app-safety-note">Manifest {plugin.manifestSha256.slice(0, 12)}…</p>}
      <p>Plugins use declared skills and approved MCP read tools. External account connections are not supported by this catalog.</p>
      {entry.catalog && <p>Catalog versions: {entry.catalog.versions.join(', ') || 'None'}</p>}
    </details>
    <div className="app-actions">
      {!plugin && <Button onClick={() => props.onInstall(entry.id)} disabled={props.busy || !latestVersion}>Install for this project</Button>}
      {plugin?.status === 'disabled' && <Button variant="outline" onClick={() => props.onBeginEnable(plugin)} disabled={props.busy}>Review access and enable</Button>}
      {plugin?.status === 'enabled' && <Button variant="outline" onClick={() => props.onPluginAction(plugin, 'disable')} disabled={props.busy}>Disable</Button>}
      {plugin && plugin.status !== 'revoked' && <Button variant="ghost" className="app-revoke" onClick={() => props.onPluginAction(plugin, 'revoke')} disabled={props.busy}>Revoke access</Button>}
      {plugin?.status === 'revoked' && <span className="apps-muted">Revoked access cannot be restored for this installation.</span>}
      {plugin && canUpdate && latestVersion && <Button variant="outline" onClick={() => props.onUpdate(plugin, latestVersion)} disabled={props.busy}>Update to {latestVersion}</Button>}
      {plugin && !confirmUninstall && <Button variant="ghost" className="app-revoke" onClick={() => setConfirmUninstall(true)} disabled={props.busy}>Uninstall</Button>}
    </div>
    {plugin && confirmUninstall && <div className="plugin-directory-confirm" role="group" aria-label={`Confirm uninstall of ${plugin.name}`}>
      <p>Remove {plugin.name} from this project and revoke its access? Its activity history will remain.</p>
      <div className="app-actions"><Button variant="outline" onClick={() => setConfirmUninstall(false)} disabled={props.busy}>Cancel</Button>
        <Button variant="ghost" className="app-revoke" onClick={() => { setConfirmUninstall(false); props.onPluginAction(plugin, 'uninstall'); }} disabled={props.busy}>Confirm uninstall</Button></div>
    </div>}
    {plugin && props.enableTargetId === plugin.id && plugin.status === 'disabled' && <PluginScopeConfirmation key={`${props.projectId}/${plugin.id}/${plugin.version}`}
      pluginId={plugin.id} pluginName={plugin.name} requestedPermissions={plugin.permissions} busy={props.busy}
      onCancel={() => props.onCancelEnable(plugin.id)} onConfirm={permissions => props.onConfirmEnable(plugin, permissions)} />}
    {plugin && props.client && props.projectId && <>
      {plugin.id.startsWith('echa.user.') && <ExportPlugin key={`${props.projectId}/${plugin.id}/${plugin.manifestSha256}`}
        client={props.client} projectId={props.projectId} plugin={plugin} />}
      {plugin.status !== 'revoked' && <PluginSettings key={`${props.projectId}/${plugin.id}/${plugin.version}`} client={props.client}
        projectId={props.projectId} pluginId={plugin.id} disabled={Boolean(props.busy)} />}
      <PluginHistory client={props.client} projectId={props.projectId} pluginId={plugin.id} revision={plugin.updatedAt} />
    </>}
    {!plugin && props.client && props.projectId && <PluginHistory client={props.client} projectId={props.projectId} pluginId={entry.id} revision="available" />}
  </article></li>;
}

export function PluginDirectory(props: PluginDirectoryProps) {
  const id = useId();
  const [search, setSearch] = useState('');
  const [availability, setAvailability] = useState<'all' | PluginAvailability>('all');
  const [category, setCategory] = useState<'all' | PluginCategory>('all');
  const [status, setStatus] = useState<'all' | ProjectPlugin['status']>('all');
  const [capability, setCapability] = useState<'none' | 'skills' | 'mcp'>('none');
  const entries = useMemo(() => buildPluginDirectory(props.catalog, props.plugins), [props.catalog, props.plugins]);
  const visible = useMemo(() => filterPluginDirectory(entries, { search, availability, category, status }), [entries, search, availability, category, status]);
  const filtered = Boolean(search.trim() || availability !== 'all' || category !== 'all' || status !== 'all');
  function clearFilters() { setSearch(''); setAvailability('all'); setCategory('all'); setStatus('all'); }
  return <section className="apps-section plugin-directory" aria-labelledby="plugin-directory-title">
    <div className="apps-section-heading"><div><p className="apps-eyebrow">ECHA CATALOG</p><h2 id="plugin-directory-title" tabIndex={-1}>Plugin directory</h2></div></div>
    <div className="plugin-directory-filters">
      <label htmlFor={`${id}-search`}>Search plugins<input id={`${id}-search`} type="search" value={search} onChange={event => setSearch(event.target.value)} placeholder="Name, publisher or capability" /></label>
      <label htmlFor={`${id}-availability`}>Installation state<select id={`${id}-availability`} value={availability} onChange={event => setAvailability(event.target.value as 'all' | PluginAvailability)}>
        <option value="all">All states</option><option value="installed">Installed</option><option value="available">Available</option>
      </select></label>
      <label htmlFor={`${id}-category`}>Category<select id={`${id}-category`} value={category} onChange={event => setCategory(event.target.value as 'all' | PluginCategory)}>
        <option value="all">All categories</option><option value="skills">Skills</option><option value="mcp">MCP tools</option><option value="other">Other</option>
      </select></label>
      <label htmlFor={`${id}-status`}>Access status<select id={`${id}-status`} value={status} onChange={event => setStatus(event.target.value as 'all' | ProjectPlugin['status'])}>
        <option value="all">Any access status</option><option value="enabled">Enabled</option><option value="disabled">Disabled</option><option value="revoked">Revoked</option>
      </select></label>
    </div>
    <div className="plugin-directory-recommendations">
      <label htmlFor={`${id}-recommend`}>Recommend for a capability</label>{' '}
      <select id={`${id}-recommend`} value={capability} onChange={event => setCapability(event.target.value as 'none' | 'skills' | 'mcp')}>
        <option value="none">Choose a capability</option><option value="skills">Skill instructions</option><option value="mcp">MCP read tools</option>
      </select>
      {capability !== 'none' && <>
        <p>Matching declared capabilities, with enabled plugins first.</p>
        {recommendPlugins(entries, capability).length ? <ul>{recommendPlugins(entries, capability).map(entry => <li key={entry.id}>
          <button className="text-button" type="button" onClick={() => { clearFilters(); setSearch(entry.id); }}>
            {entry.installed?.name ?? entry.catalog?.name ?? entry.id}
          </button>
        </li>)}</ul> : <p>No matching plugins are currently available.</p>}
      </>}
    </div>
    <p className="apps-muted" role="status">{visible.length} of {entries.length} plugins{category !== 'all' ? ` · Matching ${categoryLabels[category]}` : ''}</p>
    {filtered && <button className="text-button" type="button" onClick={clearFilters}>Clear filters</button>}
    {!visible.length && <p className="apps-empty">{filtered ? 'No plugins match these filters.' : 'No plugins are currently available for this project.'}</p>}
    <ul className="apps-list">{visible.map(entry => <DirectoryCard key={`${props.projectId}/${entry.id}`} {...props} entry={entry} />)}</ul>
  </section>;
}
