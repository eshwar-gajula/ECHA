import { lstat, readFile, realpath } from 'node:fs/promises';
import { basename, dirname } from 'node:path';
import { WindowsUiaService, type WindowsUiaTransport, type WindowsUiaTree, type WindowsUiaAction } from './windows-uia.js';

export type NotepadWindowIdentity = { hwnd: string; process_id: number; creation_time: string; session_id: number };
type Identity = NotepadWindowIdentity;
type Window = { identity: Identity; process_name: string; title: string; foreground: boolean };

/** Narrow the transport before granting any capability. A reused or brokered
 * Notepad window is deliberately ineligible unless it is the exact child. */
export function ownedNotepadTransport(base: WindowsUiaTransport, pid: number, filename: string): WindowsUiaTransport {
  if (!Number.isSafeInteger(pid) || pid < 1 || !/^echa-uia-[a-f0-9]{32}\.txt$/u.test(filename)) throw new Error('INVALID_FIXTURE_IDENTITY');
  let pinned: Identity | undefined;
  const same = (a: Identity, b: Identity) => a.hwnd === b.hwnd && a.process_id === b.process_id &&
    a.creation_time === b.creation_time && a.session_id === b.session_id;
  const requirePinned = (target: Identity) => {
    if (!pinned || !same(pinned, target)) throw new Error('FIXTURE_IDENTITY_CHANGED');
  };
  return {
    available: () => base.available?.() ?? true,
    async enumerate(signal) {
      const result = await base.enumerate(signal) as { windows?: Window[]; truncated?: boolean };
      const matches = result.windows?.filter(window => window.identity.process_id === pid &&
        window.process_name.toLowerCase() === 'notepad.exe' &&
        (window.title === filename || window.title === `${filename} - Notepad`)) ?? [];
      if (matches.length !== 1) throw new Error('FIXTURE_WINDOW_NOT_UNIQUE');
      if (pinned && !same(pinned, matches[0]!.identity)) throw new Error('FIXTURE_IDENTITY_CHANGED');
      pinned = { ...matches[0]!.identity };
      return { windows: matches, truncated: false };
    },
    inspect(target, signal) { requirePinned(target); return base.inspect(target, signal); },
    act(target, action, signal) { requirePinned(target); return base.act(target, action, signal); }
  };
}

/** Packaged Notepad can hand off a launch to a new process. Only a unique
 * fixture-titled window belonging to a newly created, independently verified
 * registered Notepad process may be pinned. Never fall back to title alone. */
export function handedOffNotepadTransport(base: WindowsUiaTransport, filename: string, earliestCreation: string,
  verifyProcess: (identity: NotepadWindowIdentity) => Promise<boolean>, onPinned: (identity: NotepadWindowIdentity) => void): WindowsUiaTransport {
  if (!/^echa-uia-[a-f0-9]{32}\.txt$/u.test(filename) || !/^\d{1,20}$/u.test(earliestCreation)) throw new Error('INVALID_FIXTURE_IDENTITY');
  let pinned: Identity | undefined;
  const same = (a: Identity, b: Identity) => a.hwnd === b.hwnd && a.process_id === b.process_id &&
    a.creation_time === b.creation_time && a.session_id === b.session_id;
  const requirePinned = (target: Identity) => { if (!pinned || !same(pinned, target)) throw new Error('FIXTURE_IDENTITY_CHANGED'); };
  return {
    available: () => base.available?.() ?? true,
    async enumerate(signal) {
      const result = await base.enumerate(signal) as { windows?: Window[]; truncated?: boolean };
      if (result.truncated || !Array.isArray(result.windows)) throw new Error('FIXTURE_WINDOW_NOT_UNIQUE');
      const matches = result.windows.filter(window => window.process_name.toLowerCase() === 'notepad.exe' &&
        (window.title === filename || window.title === `${filename} - Notepad`));
      if (matches.length !== 1) throw new Error('FIXTURE_WINDOW_NOT_UNIQUE');
      const identity = matches[0]!.identity;
      if (!/^\d{1,20}$/u.test(identity.creation_time) || BigInt(identity.creation_time) < BigInt(earliestCreation) ||
          pinned && !same(pinned, identity)) throw new Error('FIXTURE_IDENTITY_CHANGED');
      // A packaged process can disappear during handoff. Retry discovery only
      // while no identity has been pinned; no action is permitted in this state.
      if (!await verifyProcess(identity)) throw new Error(pinned ? 'FIXTURE_IDENTITY_CHANGED' : 'FIXTURE_WINDOW_NOT_UNIQUE');
      pinned = { ...identity }; onPinned({ ...pinned });
      return { windows: matches, truncated: false };
    },
    inspect(target, signal) { requirePinned(target); return base.inspect(target, signal); },
    act(target, action, signal) { requirePinned(target); return base.act(target, action, signal); }
  };
}

function selectAction(tree: WindowsUiaTree, kind: 'edit' | 'save' | 'file-menu', value: string): WindowsUiaAction {
  if (tree.truncated) throw new Error('FIXTURE_TREE_TRUNCATED');
  const matches = tree.nodes.filter(node => !node.password && node.bounds.right > node.bounds.left && node.bounds.bottom > node.bounds.top &&
    (kind === 'edit' ? (node.controlType === 50030 || (node.controlType === 50004 && !!node.automationId))
      : (node.controlType === 50000 || node.controlType === 50011) && node.name.replace(/&/gu, '') === (kind === 'save' ? 'Save' : 'File')));
  if (matches.length !== 1) throw new Error(kind === 'edit' ? 'FIXTURE_EDITOR_NOT_UNIQUE' : kind === 'save' ? 'FIXTURE_SAVE_NOT_UNIQUE' : 'FIXTURE_MENU_NOT_UNIQUE');
  const node = matches[0]!;
  const common = { automationId: node.automationId, expectedName: node.name, expectedBounds: node.bounds };
  if (kind !== 'edit') return { kind: 'invoke', controlType: node.controlType as 50000 | 50011, ...common };
  if (node.controlType === 50004) return { kind: 'set-value', controlType: 50004, ...common, value };
  return { kind: 'set-value', controlType: 50030, ...common, value };
}

/** Execute one approved edit and one approved save on the already-pinned fixture.
 * Native UIA independently checks identity, foreground, and control bounds. */
export async function runNotepadFixtureActions(service: WindowsUiaService, project: string, expected: string,
  file: string, fixtureDirectory: string, signal: AbortSignal): Promise<void> {
  const verifyFile = async () => {
    if (!/^echa-uia-[a-f0-9]{32}\.txt$/u.test(basename(file)) ||
        await realpath(dirname(file)) !== await realpath(fixtureDirectory) || await realpath(file) !== file) {
      throw new Error('INVALID_FIXTURE_FILE');
    }
    const info = await lstat(file);
    if (!info.isFile() || info.isSymbolicLink() || info.nlink !== 1 || info.size > 16_384) throw new Error('INVALID_FIXTURE_FILE');
  };
  await verifyFile();
  const list = await service.listWindows(project, signal);
  if (list.windows.length !== 1) throw new Error('FIXTURE_WINDOW_NOT_UNIQUE');
  const target = list.windows[0]!;
  const edit = selectAction(await service.inspect(project, target.id, signal), 'edit', expected);
  await service.executeAction(project, service.approveAction(project, target.id, edit).approvalId, signal);
  let tree = await service.inspect(project, target.id, signal);
  let save: WindowsUiaAction;
  try { save = selectAction(tree, 'save', expected); }
  catch (error) {
    if (!(error instanceof Error) || error.message !== 'FIXTURE_SAVE_NOT_UNIQUE') throw error;
    const menu = selectAction(tree, 'file-menu', expected);
    await service.executeAction(project, service.approveAction(project, target.id, menu).approvalId, signal);
    tree = await service.inspect(project, target.id, signal);
    save = selectAction(tree, 'save', expected);
  }
  await service.executeAction(project, service.approveAction(project, target.id, save).approvalId, signal);
  // Saving can complete after the UIA invocation returns. Poll only the owned
  // file, with a bounded deadline and cancellation.
  for (let attempt = 0; attempt < 20; attempt++) {
    signal.throwIfAborted();
    await verifyFile();
    if (await readFile(file, 'utf8') === expected) return;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error('FIXTURE_CONTENT_MISMATCH');
}
