import type { createApi, PluginCatalogEntry, PluginPermission, ProjectEvent, ProjectPlugin } from '../api';

export type PluginCategory = 'skills' | 'mcp' | 'other';
export type PluginAvailability = 'installed' | 'available';
export type DirectoryEntry = {
  id: string;
  catalog?: PluginCatalogEntry;
  installed?: ProjectPlugin;
  categories: PluginCategory[];
};

export const categoryLabels: Record<PluginCategory, string> = {
  skills: 'Skills', mcp: 'MCP tools', other: 'Other'
};

function categoriesFor(permissions: readonly PluginPermission[]): PluginCategory[] {
  const categories: PluginCategory[] = [];
  if (permissions.includes('skills.read')) categories.push('skills');
  if (permissions.includes('mcp.read')) categories.push('mcp');
  return categories.length ? categories : ['other'];
}

/** Installed records remain visible if a catalog entry has been removed. */
export function buildPluginDirectory(catalog: readonly PluginCatalogEntry[], plugins: readonly ProjectPlugin[]): DirectoryEntry[] {
  const entries = new Map<string, DirectoryEntry>();
  for (const item of catalog) entries.set(item.id, { id: item.id, catalog: item, categories: categoriesFor(item.permissions) });
  for (const plugin of plugins) {
    const entry = entries.get(plugin.id);
    entries.set(plugin.id, { id: plugin.id, catalog: entry?.catalog, installed: plugin, categories: categoriesFor(plugin.permissions) });
  }
  return [...entries.values()].sort((a, b) => {
    const aName = a.installed?.name ?? a.catalog?.name ?? a.id;
    const bName = b.installed?.name ?? b.catalog?.name ?? b.id;
    return aName.localeCompare(bName) || a.id.localeCompare(b.id);
  });
}

export function filterPluginDirectory(entries: readonly DirectoryEntry[], filters: {
  search: string; availability: 'all' | PluginAvailability; category: 'all' | PluginCategory;
  status?: 'all' | ProjectPlugin['status'];
}): DirectoryEntry[] {
  const terms = filters.search.toLocaleLowerCase().trim().split(/\s+/).filter(Boolean);
  return entries.filter(entry => {
    if (filters.availability === 'installed' && !entry.installed) return false;
    if (filters.availability === 'available' && (entry.installed || !entry.catalog)) return false;
    if (filters.status && filters.status !== 'all' && entry.installed?.status !== filters.status) return false;
    if (filters.category !== 'all' && !entry.categories.includes(filters.category)) return false;
    const item = entry.installed ?? entry.catalog;
    const searchable = [entry.id, item?.name, item?.description, item?.publisher,
      ...entry.categories.map(category => categoryLabels[category]), ...(item?.permissions ?? []),
      ...(entry.installed?.skills.flatMap(skill => [skill.id, skill.description]) ?? []),
      ...(entry.installed?.mcpTools ?? [])].filter(Boolean).join(' ').toLocaleLowerCase();
    return terms.every(term => searchable.includes(term));
  });
}

/** Recommend only plugins declaring the capability the user selected. */
export function recommendPlugins(entries: readonly DirectoryEntry[], capability: 'skills' | 'mcp'): DirectoryEntry[] {
  const priority = (entry: DirectoryEntry) => entry.installed?.status === 'enabled' ? 0 : entry.installed ? 1 : 2;
  return entries.filter(entry => entry.categories.includes(capability) && entry.installed?.status !== 'revoked' &&
    (entry.installed || entry.catalog?.versions.length))
    .sort((a, b) => priority(a) - priority(b) || (a.installed?.name ?? a.catalog?.name ?? a.id)
      .localeCompare(b.installed?.name ?? b.catalog?.name ?? b.id)).slice(0, 3);
}

export type PluginHistoryEntry = { sequence: number; createdAt: string; action: string };
export type PluginHistory = { entries: PluginHistoryEntry[]; truncated: boolean };

const pluginEventLabels: Readonly<Record<string, string>> = {
  'plugin.installed': 'Installed', 'plugin.updated': 'Updated', 'plugin.enabled': 'Enabled',
  'plugin.disabled': 'Disabled', 'plugin.revoked': 'Access revoked', 'plugin.uninstalled': 'Uninstalled',
  'plugin.configured': 'Settings changed', 'plugin.tool-call': 'MCP tool called'
};

/** Only display known event names. Event payloads may contain private data. */
export function pluginHistoryEntry(event: ProjectEvent, projectId: string, pluginId: string): PluginHistoryEntry | null {
  if (event.scopeId !== projectId || !Object.hasOwn(pluginEventLabels, event.type)) return null;
  const payload = event.payload;
  if (!payload || typeof payload !== 'object' || Array.isArray(payload) || !('pluginId' in payload) || payload.pluginId !== pluginId) return null;
  if (!Number.isSafeInteger(event.sequence) || !Number.isFinite(Date.parse(event.createdAt))) return null;
  const outcome = event.type === 'plugin.tool-call' && 'outcome' in payload &&
    (payload.outcome === 'succeeded' || payload.outcome === 'failed') ? ` (${payload.outcome})` : '';
  return { sequence: event.sequence, createdAt: event.createdAt, action: pluginEventLabels[event.type]! + outcome };
}

/** Limit audit scanning to five project pages and report incomplete coverage. */
export async function readPluginHistory(client: Pick<ReturnType<typeof createApi>, 'eventHistory'>,
  projectId: string, pluginId: string, signal?: AbortSignal): Promise<PluginHistory> {
  const entries: PluginHistoryEntry[] = [];
  const result = (truncated: boolean): PluginHistory => ({ entries: entries.sort((a, b) => b.sequence - a.sequence), truncated });
  let cursor: number | undefined;
  for (let pageIndex = 0; pageIndex < 5; pageIndex++) {
    const page = await client.eventHistory(projectId, 100, cursor, signal);
    for (const event of page.events) {
      const entry = pluginHistoryEntry(event, projectId, pluginId);
      if (entry) entries.push(entry);
    }
    if (!page.hasMore) return result(false);
    if (page.nextCursor === null || !Number.isSafeInteger(page.nextCursor) || page.nextCursor < 1 ||
      (cursor !== undefined && page.nextCursor >= cursor)) return result(true);
    cursor = page.nextCursor;
  }
  return result(true);
}
