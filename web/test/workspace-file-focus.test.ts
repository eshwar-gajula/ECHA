import assert from 'node:assert/strict';
import test from 'node:test';
import { mayRestoreWorkspaceFocus, workspaceFileFocusReady } from '../src/ui/workspace-file-focus.js';

const loading = { directory: 'src', selectedPath: 'src/file.ts', directoryError: false, fileError: false };

test('folder and file focus waits for the exact requested result or scoped error', () => {
  const directory = { kind: 'directory' as const, path: 'src' };
  const file = { kind: 'file' as const, path: 'src/file.ts' };
  assert.equal(workspaceFileFocusReady(directory, loading), false);
  assert.equal(workspaceFileFocusReady(directory, { ...loading, directoryPath: 'src' }), true);
  assert.equal(workspaceFileFocusReady(directory, { ...loading, directoryError: true }), true);
  assert.equal(workspaceFileFocusReady(directory, { ...loading, directory: 'other', directoryError: true }), false);
  assert.equal(workspaceFileFocusReady(file, { ...loading, filePath: 'other.ts' }), false);
  assert.equal(workspaceFileFocusReady(file, { ...loading, filePath: 'src/file.ts' }), true);
  assert.equal(workspaceFileFocusReady(file, { ...loading, fileError: true }), true);
});

test('focus restoration never steals focus from another connected control', () => {
  const body = {} as HTMLElement, origin = { isConnected: true } as HTMLElement;
  const other = { isConnected: true } as HTMLElement;
  assert.equal(mayRestoreWorkspaceFocus(origin, origin, body), true);
  assert.equal(mayRestoreWorkspaceFocus(origin, body, body), true);
  assert.equal(mayRestoreWorkspaceFocus(origin, other, body), false);
});
