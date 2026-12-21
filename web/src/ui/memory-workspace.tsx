import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import type { createApi, MemoryCaptureStatus, MemoryItem, MemorySettings, MemoryType } from '../api';
import { MemoryCorrection } from './memory-correction';
import { SemanticMemoryControls } from './semantic-memory-controls';
import { MemorySourceLink, type MemorySource } from './memory-source-link';
import { mayRecoverMemoryFocus, memoryFocusCandidates } from './memory-focus';

export type MemoryWorkspaceProps = {
  projectId: string | null;
  initialMemoryId?: string | null;
  client?: ReturnType<typeof createApi> | null;
  onCorrected?: (item: MemoryItem) => void;
  onOpenSource?: (source: MemorySource) => void;
  memories: readonly MemoryItem[];
  captureStatus: MemoryCaptureStatus;
  settings: MemorySettings;
  loading?: boolean;
  error?: string | null;
  settingsBusy?: boolean;
  onSearch: (query: string) => Promise<void>;
  onCreate: (content: string) => Promise<boolean>;
  onDelete: (id: string) => Promise<boolean>;
  onSettingsChange: (settings: MemorySettings) => Promise<boolean | void>;
  onRetry?: () => void;
};

function formatDate(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? 'Date unavailable' : date.toLocaleDateString();
}

type MemoryKindFilter = 'all' | MemoryType;
type RetentionFilter = 'all' | 'expiring' | 'kept';

/** Filter the loaded project results without changing the server search. */
export function filterSavedMemories(memories: readonly MemoryItem[], kind: MemoryKindFilter, retention: RetentionFilter): MemoryItem[] {
  return memories.filter(memory => (kind === 'all' || memory.memoryType === kind) &&
    (retention === 'all' || (retention === 'expiring' ? Boolean(memory.expiresAt) : !memory.expiresAt)));
}

export function MemoryWorkspace({ projectId, initialMemoryId = null, client = null, onCorrected, onOpenSource, memories, captureStatus, settings, loading = false, error = null,
  settingsBusy = false, onSearch, onCreate, onDelete, onSettingsChange, onRetry }: MemoryWorkspaceProps) {
  const [query, setQuery] = useState('');
  const [kind, setKind] = useState<MemoryKindFilter>('all');
  const [retention, setRetention] = useState<RetentionFilter>('all');
  const [appliedQuery, setAppliedQuery] = useState('');
  const [draft, setDraft] = useState('');
  const [busyAction, setBusyAction] = useState('');
  const [actionError, setActionError] = useState('');
  const [status, setStatus] = useState('');
  const [openedMemory, setOpenedMemory] = useState<MemoryItem | null>(null);
  const [openError, setOpenError] = useState('');
  const [forgetTarget, setForgetTarget] = useState<string | null>(null);
  const [forgetError, setForgetError] = useState('');
  const [olderMemories, setOlderMemories] = useState<MemoryItem[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null | undefined>(undefined);
  const [pageBusy, setPageBusy] = useState(false);
  const [pageError, setPageError] = useState('');
  const pageRequest = useRef<AbortController | null>(null);
  useEffect(() => {
    pageRequest.current?.abort(); pageRequest.current = null;
    setOlderMemories([]); setNextCursor(undefined); setPageBusy(false); setPageError('');
    return () => { pageRequest.current?.abort(); pageRequest.current = null; };
  }, [projectId, client, appliedQuery, memories]);
  async function loadOlder() {
    if (!client || !projectId || pageRequest.current || nextCursor === null) return;
    const controller = new AbortController(); pageRequest.current = controller;
    setPageBusy(true); setPageError('');
    try {
      let cursor: string | null | undefined = nextCursor;
      let firstPage: MemoryItem[] = [];
      if (cursor === undefined) {
        const first = await client.memoryPage(projectId, appliedQuery, null, controller.signal);
        firstPage = first.memories; cursor = first.nextCursor;
      }
      const result = cursor ? await client.memoryPage(projectId, appliedQuery, cursor, controller.signal) : null;
      if (controller.signal.aborted) return;
      setOlderMemories(current => {
        const seen = new Set(current.map(item => item.id));
        return [...current, ...[...firstPage, ...(result?.memories ?? [])].filter(item => {
          if (item.projectId !== projectId || seen.has(item.id)) return false;
          seen.add(item.id); return true;
        })];
      });
      setNextCursor(result?.nextCursor ?? null);
    } catch { if (!controller.signal.aborted) setPageError('Could not load older memories. Try again.'); }
    finally { if (pageRequest.current === controller) { pageRequest.current = null; setPageBusy(false); } }
  }
  const forgetHeading = useRef<HTMLHeadingElement>(null);
  const listHeading = useRef<HTMLHeadingElement>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  const memoryCards = useRef(new Map<string, HTMLLIElement>());
  const forgetRecovery = useRef<{ candidates: string[]; previous: Element | null } | null>(null);
  const forgetLock = useRef(false);
  const focusAfterForget = useRef(false);
  const focusedCard = useRef<HTMLLIElement>(null);
  useLayoutEffect(() => {
    if (forgetTarget) forgetHeading.current?.focus();
    else if (focusAfterForget.current) { focusAfterForget.current = false; listHeading.current?.focus(); }
  }, [forgetTarget]);
  useEffect(() => {
    setOpenedMemory(null); setOpenError('');
    setKind('all'); setRetention('all'); setQuery(''); setAppliedQuery('');
    if (!client || !projectId || !initialMemoryId) return;
    const controller = new AbortController();
    void client.getMemory(projectId, initialMemoryId, controller.signal).then(item => {
      if (controller.signal.aborted) return;
      if (item.id !== initialMemoryId || item.projectId !== projectId) { setOpenError('This memory is unavailable in this project.'); return; }
      setOpenedMemory(item);
    }).catch(() => { if (!controller.signal.aborted) setOpenError('This memory is unavailable or has been removed.'); });
    return () => controller.abort();
  }, [client, projectId, initialMemoryId]);
  useEffect(() => { if (openedMemory) focusedCard.current?.focus(); }, [openedMemory]);
  const combinedMemories = [...memories, ...olderMemories.filter(item => item.projectId === projectId && !memories.some(first => first.id === item.id))];
  const loadedMemories = openedMemory && openedMemory.projectId === projectId
    ? [openedMemory, ...combinedMemories.filter(item => item.id !== openedMemory.id)] : combinedMemories;
  const visibleMemories = filterSavedMemories(loadedMemories, kind, retention);
  useLayoutEffect(() => {
    const recovery = forgetRecovery.current;
    if (!recovery || forgetTarget) return;
    forgetRecovery.current = null;
    if (!mayRecoverMemoryFocus(document.activeElement, document.body, recovery.previous)) return;
    const next = recovery.candidates.map(id => memoryCards.current.get(id)).find(Boolean);
    (next ?? listHeading.current)?.focus();
  }, [forgetTarget, visibleMemories]);
  const hasFilters = kind !== 'all' || retention !== 'all';
  const forgetTargetVisible = forgetTarget === null || visibleMemories.some(item => item.id === forgetTarget);
  useEffect(() => {
    if (forgetTarget && !forgetTargetVisible && !forgetLock.current) {
      focusAfterForget.current = true; setForgetTarget(null); setForgetError('');
    }
  }, [forgetTarget, forgetTargetVisible]);

  async function search(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!projectId || busyAction) return;
    setBusyAction('search'); setActionError(''); setStatus('');
    try { await onSearch(query.trim()); setAppliedQuery(query.trim()); setOpenedMemory(null); }
    catch { setActionError('Could not search project memory. Try again.'); }
    finally { setBusyAction(''); }
  }

  async function clearSearch() {
    if (!projectId || busyAction) return;
    const previous = document.activeElement;
    setBusyAction('search'); setActionError(''); setStatus('');
    try { await onSearch(''); setQuery(''); setAppliedQuery(''); setOpenedMemory(null); setKind('all'); setRetention('all'); }
    catch { setActionError('Could not reload project memories. Try again.'); }
    finally {
      setBusyAction('');
      requestAnimationFrame(() => { if (mayRecoverMemoryFocus(document.activeElement, document.body, previous)) searchInput.current?.focus(); });
    }
  }

  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const content = draft.trim();
    if (!projectId || !content || busyAction) return;
    setBusyAction('create'); setActionError(''); setStatus('');
    try {
      if (await onCreate(content)) { setDraft(''); setStatus('Memory saved.'); }
      else setActionError('Could not save this memory. Try again.');
    } catch { setActionError('Could not save this memory. Try again.'); }
    finally { setBusyAction(''); }
  }

  async function forget(id: string) {
    if (!projectId || busyAction || forgetLock.current || forgetTarget !== id) return;
    forgetLock.current = true;
    const previous = document.activeElement;
    const candidates = memoryFocusCandidates(visibleMemories.map(item => item.id), id);
    setBusyAction(id); setForgetError(''); setStatus('');
    try {
      if (await onDelete(id)) {
        if (openedMemory?.id === id) setOpenedMemory(null);
        forgetRecovery.current = { candidates, previous };
        focusAfterForget.current = false; setForgetTarget(null); setStatus('Memory forgotten.');
      } else setForgetError('Could not remove this memory. Try again.');
    } catch { setForgetError('Could not remove this memory. Try again.'); }
    finally { forgetLock.current = false; setBusyAction(''); }
  }

  function cancelForget(id: string) {
    if (forgetLock.current) return;
    setForgetTarget(null); setForgetError('');
    requestAnimationFrame(() => document.getElementById(`forget-memory-${id}`)?.focus());
  }

  async function updateSettings(next: MemorySettings) {
    if (!projectId || settingsBusy) return;
    setActionError(''); setStatus('');
    try {
      const saved = await onSettingsChange(next);
      if (saved === false) setActionError('Could not update memory settings. Try again.');
      else setStatus('Memory settings updated.');
    }
    catch { setActionError('Could not update memory settings. Try again.'); }
  }

  return <section className="memory-workspace" aria-labelledby="memory-workspace-title">
    <header className="memory-workspace-header">
      <div>
        <p className="memory-eyebrow">PERSONAL AGENT · PROJECT KNOWLEDGE</p>
        <h1 id="memory-workspace-title">Memory</h1>
        <p className="memory-intro">Review what ECHA remembers for this project, change automatic capture, or remove a memory at any time.</p>
      </div>
      <div className="memory-capture-summary" aria-label="Memory capture activity">
        <span><strong>{captureStatus.queued}</strong> waiting</span>
        <span><strong>{captureStatus.processing}</strong> processing</span>
        <span><strong>{captureStatus.completed}</strong> saved</span>
      </div>
    </header>

    {!projectId && <section className="memory-notice" role="status">Choose a project to view or manage its memories.</section>}
    {error && <div className="memory-error" role="alert"><span>{error}</span>{onRetry && <button type="button" onClick={onRetry}>Try again</button>}</div>}
    {actionError && <p className="memory-error" role="alert">{actionError}</p>}
    {openError && <p className="memory-error" role="alert">{openError}</p>}
    {status && <p className="memory-status" role="status" aria-live="polite">{status}</p>}

    <section className="memory-panel" aria-labelledby="memory-controls-title">
      <div className="memory-panel-heading"><div><p className="memory-eyebrow">YOUR CONTROL</p><h2 id="memory-controls-title">Capture and retention</h2></div></div>
      <p className="memory-explanation">Automatic capture is optional and off by default. When enabled, ECHA processes eligible stable preferences and project facts locally, records their source, and expires automatic memories after the period below. Manually saved memories stay until you remove them. Retrieval follows the current chat privacy mode.</p>
      <label className="memory-toggle">
        <input type="checkbox" checked={settings.autoCaptureEnabled} disabled={!projectId || settingsBusy}
          onChange={event => void updateSettings({ ...settings, autoCaptureEnabled: event.target.checked })} />
        <span><strong>Automatically remember eligible messages</strong><small>Secret-like messages are skipped.</small></span>
      </label>
      <div className="memory-retention-row">
        <label htmlFor="memory-workspace-retention">Automatic memory retention</label>
        <select id="memory-workspace-retention" value={settings.retentionDays} disabled={!projectId || settingsBusy}
          onChange={event => void updateSettings({ ...settings, retentionDays: Number(event.target.value) as MemorySettings['retentionDays'] })}>
          <option value={30}>30 days</option><option value={90}>90 days</option><option value={365}>365 days</option>
        </select>
      </div>
    </section>

    {client && projectId && <SemanticMemoryControls client={client} projectId={projectId}
      revision={memories.map(memory => `${memory.id}:${memory.revision}`).join('|')} onSelect={memory => {
      if (memory.projectId !== projectId) { setActionError('This memory is unavailable in this project.'); return; }
      setOpenedMemory(memory); setKind('all'); setRetention('all');
      setQuery(''); setAppliedQuery(''); setActionError('');
      void onSearch('').catch(() => setActionError('Could not refresh saved memories. Try again.'));
      document.getElementById('memory-list-title')?.scrollIntoView({ block: 'start', behavior: 'smooth' });
    }} />}

    <section className="memory-panel" aria-labelledby="memory-list-title">
      <div className="memory-panel-heading"><div><p className="memory-eyebrow">SAVED FOR THIS PROJECT</p><h2 id="memory-list-title" ref={listHeading} tabIndex={-1}>Memories</h2></div><span className="memory-count" aria-label={`${visibleMemories.length} memories displayed`}>{visibleMemories.length}</span></div>
      <form className="memory-search" onSubmit={event => void search(event)}>
        <label htmlFor="memory-workspace-search">Search memories</label>
        <div className="memory-search-row"><input ref={searchInput} id="memory-workspace-search" type="search" value={query} maxLength={200} onChange={event => setQuery(event.target.value)} placeholder="Find a preference, decision, or fact" disabled={!projectId || busyAction !== ''} />
          <button type="submit" disabled={!projectId || busyAction !== ''}>{busyAction === 'search' ? 'Searching…' : 'Search'}</button></div>
      </form>
      <fieldset className="memory-filters" disabled={!projectId || busyAction !== ''}>
        <legend>Filter loaded memories</legend>
        <label>Memory type<select value={kind} onChange={event => setKind(event.target.value as MemoryKindFilter)}>
          <option value="all">All types</option><option value="note">Notes</option><option value="preference">Preferences</option>
          <option value="project">Project</option><option value="decision">Decisions</option><option value="fact">Facts</option>
        </select></label>
        <label>Retention<select value={retention} onChange={event => setRetention(event.target.value as RetentionFilter)}>
          <option value="all">Any retention</option><option value="expiring">Expiring</option><option value="kept">Kept until forgotten</option>
        </select></label>
        {hasFilters && <button type="button" onClick={() => { setKind('all'); setRetention('all'); searchInput.current?.focus(); }}>Clear filters</button>}
      </fieldset>
      {projectId && !loading && <p className="memory-filter-summary" role="status">Showing {visibleMemories.length} of {loadedMemories.length} loaded memories{appliedQuery ? ` for “${appliedQuery}”` : ''}.</p>}
      {client && projectId && memories.length >= 50 && nextCursor !== null && <button type="button" disabled={pageBusy}
        onClick={() => void loadOlder()} aria-busy={pageBusy}>{pageBusy ? 'Loading older memories…' : pageError ? 'Retry older memories' : 'Load older memories'}</button>}
      {pageError && <p role="alert" className="memory-error">{pageError}</p>}
      {appliedQuery && <button className="memory-clear-search" type="button" disabled={busyAction !== ''} onClick={() => void clearSearch()}>Clear search</button>}
      <form className="memory-create" onSubmit={event => void create(event)}>
        <label htmlFor="memory-workspace-draft">Save a memory</label>
        <textarea id="memory-workspace-draft" rows={3} maxLength={4000} value={draft} onChange={event => setDraft(event.target.value)} placeholder="A preference, project fact, or decision" disabled={!projectId || busyAction !== ''} />
        <div className="memory-create-footer"><small>Only add information you want ECHA to use in future conversations for this project.</small><button type="submit" disabled={!projectId || !draft.trim() || busyAction !== ''}>{busyAction === 'create' ? 'Saving…' : 'Save memory'}</button></div>
      </form>

      {loading && <p className="memory-empty" role="status">Loading project memories…</p>}
      {!loading && !error && !projectId && <p className="memory-empty">Select a project to view its saved memories.</p>}
      {!loading && !error && projectId && visibleMemories.length === 0 && <p className="memory-empty">{hasFilters ? 'No loaded memories match these filters. Clear the filters to see the loaded results.' : appliedQuery ? 'No memories match this search. Clear the search to see saved memories.' : 'No saved memories yet. Add a note above to get started.'}</p>}
      {visibleMemories.length > 0 && <ul className="memory-list" aria-label="Saved project memories">{visibleMemories.map(item => <li className="memory-card" key={item.id}
        ref={node => { if (node) memoryCards.current.set(item.id, node); else memoryCards.current.delete(item.id);
          if (item.id === openedMemory?.id) focusedCard.current = node; }} tabIndex={-1}>
        <p className="memory-content">{item.content}</p>
        <div className="memory-meta"><span>{item.memoryType}</span><span>{Math.round(item.confidence * 100)}% confidence</span><span>Source: {item.source}</span><span>Saved {formatDate(item.createdAt)}</span>{item.expiresAt ? <span>Expires {formatDate(item.expiresAt)}</span> : <span>Kept until forgotten</span>}</div>
        <div className="memory-card-actions">
          {client && onOpenSource && <MemorySourceLink client={client} item={item} onOpen={onOpenSource} />}
          {client && onCorrected && <MemoryCorrection key={`${projectId}-${item.id}`} client={client} item={item} onCorrected={updated => {
            if (updated.projectId !== projectId) return;
            if (openedMemory?.id === updated.id) setOpenedMemory(updated);
            onCorrected(updated);
          }} />}
          <button id={`forget-memory-${item.id}`} className="memory-forget" type="button" onClick={() => { setForgetError(''); setForgetTarget(item.id); }}
            disabled={!projectId || busyAction !== '' || Boolean(forgetTarget)} aria-label={`Forget memory: ${item.content.slice(0, 70)}`}>Forget</button>
        </div>
        {forgetTarget === item.id && <section className="memory-create" aria-labelledby="forget-memory-title" onKeyDown={event => {
          if (event.key === 'Escape' && !busyAction) { event.preventDefault(); cancelForget(item.id); }
        }}>
          <h3 id="forget-memory-title" ref={forgetHeading} tabIndex={-1}>Forget this memory?</h3>
          <p>This removes the saved memory from this project. Existing conversations remain unchanged.</p>
          <div className="memory-create-footer">
            <button type="button" disabled={busyAction !== ''} onClick={() => cancelForget(item.id)}>Keep memory</button>
            <button type="button" className="memory-forget" disabled={busyAction !== ''} onClick={() => void forget(item.id)}>{busyAction === item.id ? 'Removing…' : 'Confirm forgetting'}</button>
          </div>
          {forgetError && <p className="memory-error" role="alert">{forgetError}</p>}
        </section>}
      </li>)}</ul>}
    </section>
  </section>;
}
