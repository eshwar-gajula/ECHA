import { lazy, Suspense, useEffect, useImperativeHandle, useRef, useState, type Ref } from 'react';
import { createPortal } from 'react-dom';
import { Search, X } from 'lucide-react';
import { Button } from './button';
import type { WorkspaceSearchProps } from './workspace-search';
import type { WorkspaceSourceReference } from './workspace-source-dialog';
import { nextPaletteFocus, shouldRecoverPaletteFocus, type PaletteNavigationKey } from './command-palette-keyboard';

export type WorkspaceCommand = { id: string; label: string; keywords?: string; run: () => void };

export function filterWorkspaceCommands(commands: readonly WorkspaceCommand[], query: string) {
  const words = query.trim().toLocaleLowerCase().split(/\s+/u).filter(Boolean);
  return commands.filter(command => words.every(word => `${command.label} ${command.keywords ?? ''}`.toLocaleLowerCase().includes(word)));
}

export function isCommandPaletteShortcut(event: Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey' | 'isComposing'>) {
  return (event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && !event.isComposing && event.key.toLowerCase() === 'k';
}

export type CommandPaletteHandle = { open: (trigger?: HTMLElement | null) => void };
const WorkspaceSearch = lazy(() => import('./workspace-search').then(module => ({ default: module.WorkspaceSearch })));
const WorkspaceSourceDialog = lazy(() => import('./workspace-source-dialog').then(module => ({ default: module.WorkspaceSourceDialog })));
let searchPreload: Promise<unknown> | undefined;
function preloadWorkspaceSearch() {
  searchPreload ??= import('./workspace-search').catch(() => { searchPreload = undefined; });
}

export function CommandPalette({ commands, search: workspaceSearch, handle }: { commands: readonly WorkspaceCommand[];
  search?: WorkspaceSearchProps | undefined; handle?: Ref<CommandPaletteHandle> }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const previewOpener = useRef<HTMLElement | null>(null);
  const focusedResult = useRef<HTMLElement | null>(null);
  const [query, setQuery] = useState('');
  const [isOpen, setIsOpen] = useState(false);
  const [preview, setPreview] = useState<WorkspaceSourceReference | null>(null);
  const results = filterWorkspaceCommands(commands, query);

  useEffect(() => {
    setPreview(null);
    previewOpener.current = null;
  }, [workspaceSearch?.projectId]);

  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    // Search results update in a child component as requests finish. Recover focus
    // when its focused result is removed, unless the user has already moved it.
    const observer = new MutationObserver(() => {
      if (shouldRecoverPaletteFocus(element.open, focusedResult.current, document.activeElement, document.body)) {
        focusedResult.current = null;
        search.current?.focus();
      }
    });
    observer.observe(element, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, []);

  function closePreview() {
    setPreview(null);
    const target = previewOpener.current;
    previewOpener.current = null;
    window.requestAnimationFrame(() => { if (target?.isConnected) target.focus(); });
  }

  function moveResultFocus(key: PaletteNavigationKey) {
    const buttons = Array.from(dialog.current?.querySelectorAll<HTMLButtonElement>('[data-palette-result]') ?? []);
    const current = buttons.indexOf(document.activeElement as HTMLButtonElement);
    const next = nextPaletteFocus(current, buttons.length, key);
    if (next === null) return false;
    if (next === -1) search.current?.focus();
    else buttons[next]?.focus();
    return true;
  }

  function open(trigger?: HTMLElement | null) {
    if (!dialog.current || dialog.current.open) return;
    preloadWorkspaceSearch();
    opener.current = trigger ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null);
    setQuery('');
    setIsOpen(true);
    dialog.current.showModal();
    search.current?.focus();
  }

  useImperativeHandle(handle, () => ({ open }));

  useEffect(() => {
    function handleShortcut(event: KeyboardEvent) {
      if (!isCommandPaletteShortcut(event) || event.defaultPrevented || event.repeat) return;
      if (document.querySelector('dialog[open]')) return;
      event.preventDefault();
      preloadWorkspaceSearch();
      if (dialog.current && !dialog.current.open) {
        opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
        setQuery(''); setIsOpen(true); dialog.current.showModal(); search.current?.focus();
      }
    }
    window.addEventListener('keydown', handleShortcut);
    return () => window.removeEventListener('keydown', handleShortcut);
  }, []);

  function close(restore = true) {
    focusedResult.current = null;
    dialog.current?.close();
    setIsOpen(false);
    if (restore && opener.current?.isConnected) opener.current.focus();
    opener.current = null;
  }

  return <>
    <button type="button" className="command-palette-trigger" onFocus={preloadWorkspaceSearch} onPointerEnter={preloadWorkspaceSearch}
      onClick={event => open(event.currentTarget)} aria-haspopup="dialog" aria-keyshortcuts="Control+K Meta+K"
      aria-label={workspaceSearch ? 'Search workspace' : 'Search workspace actions'} title="Search workspace (Ctrl+K)">
      <Search aria-hidden="true" /><span>{workspaceSearch ? 'Search workspace' : 'Search workspace actions'}</span><kbd>Ctrl K</kbd>
    </button>
    {createPortal(<dialog ref={dialog} className="command-palette" aria-labelledby="command-palette-title"
      onFocusCapture={event => {
        const target = event.target;
        focusedResult.current = target instanceof HTMLElement && target.hasAttribute('data-palette-result') ? target : null;
      }}
      onKeyDown={event => {
        if (event.nativeEvent.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
        if (event.key === 'Escape') { event.preventDefault(); close(); }
        else if ((event.key === 'ArrowDown' || event.key === 'ArrowUp' || event.key === 'Home' || event.key === 'End') &&
          (event.target === search.current || (event.target instanceof HTMLElement && event.target.hasAttribute('data-palette-result')))) {
          if (moveResultFocus(event.key)) event.preventDefault();
        }
      }}
      onCancel={event => { event.preventDefault(); close(); }}>
      <div className="command-palette-heading"><h2 id="command-palette-title">{workspaceSearch ? 'Search workspace' : 'Workspace actions'}</h2>
        <Button variant="ghost" size="icon" aria-label="Close workspace search" onClick={() => close()}><X aria-hidden="true" /></Button></div>
      <label htmlFor="command-palette-search">{workspaceSearch ? 'Search workspace' : 'Search actions'}</label>
      <input ref={search} id="command-palette-search" aria-describedby="command-palette-keyboard-help" value={query} maxLength={120} onChange={event => setQuery(event.target.value)}
        onKeyDown={event => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === 'Enter' && results.length === 1 && (!workspaceSearch || query.trim().length < 2)) {
            event.preventDefault(); close(); results[0]!.run();
          }
        }} placeholder={workspaceSearch ? 'Find chats, indexed files or actions…' : 'Find a workspace or action…'} />
      <p id="command-palette-keyboard-help" className="help-text">Use the arrow keys to move between search and results. On a result, use Home or End to jump to the first or last result.</p>
      {isOpen && workspaceSearch && <Suspense fallback={<p role="status">Loading workspace search…</p>}><WorkspaceSearch key={workspaceSearch.projectId} {...workspaceSearch} value={query}
        onOpenMessage={(...args) => { close(false); workspaceSearch.onOpenMessage(...args); }}
        onOpenTask={id => { close(false); workspaceSearch.onOpenTask(id); }}
        onOpenMemory={id => { close(false); workspaceSearch.onOpenMemory(id); }}
        onOpenFile={(sourceId, sha256, startLine, endLine) => {
          previewOpener.current = opener.current;
          close(false);
          setPreview({ projectId: workspaceSearch.projectId, sourceId, sha256, startLine, endLine });
        }} /></Suspense>}
      <p role="status">{results.length} {results.length === 1 ? 'action' : 'actions'} found</p>
      {results.length ? <ul aria-label="Workspace actions">{results.map(command => <li key={command.id}><button type="button" data-palette-result
        onClick={() => { close(); command.run(); }}>{command.label}</button></li>)}</ul> : <p>No matching actions. Try another search.</p>}
    </dialog>, document.body)}
    {workspaceSearch && preview?.projectId === workspaceSearch.projectId &&
      <Suspense fallback={<p role="status">Loading source preview…</p>}><WorkspaceSourceDialog client={workspaceSearch.client} reference={preview} onClose={closePreview} /></Suspense>}
  </>;
}
