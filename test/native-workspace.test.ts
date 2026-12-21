import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  loadNativeWorkspaceAddon,
  NativeWorkspaceUnavailableError,
  NATIVE_WORKSPACE_FS_UNAVAILABLE,
  type NativeWorkspaceAddon,
  type NativeWorkspaceRoot,
} from '../src/native-workspace.js';

function createAddon(): NativeWorkspaceAddon {
  class CancellationToken {
    cancel(): void {}
  }
  const root: NativeWorkspaceRoot = {
    async readFile() { return Buffer.from('fixture'); },
    async listDirectory() { return { entries: [], truncated: false }; },
    async searchText() { return { matches: [], filesScanned: 0, bytesScanned: 0, truncated: false }; },
    async replaceFile() { return { originalSha256: '0'.repeat(64), updatedSha256: '1'.repeat(64), rollbackId: '2'.repeat(64) }; },
    async rollbackFile() { return { originalSha256: '1'.repeat(64), updatedSha256: '0'.repeat(64) }; },
  };
  return { CancellationToken, openWorkspaceRoot: () => root };
}

test('native workspace addon is unavailable without loading anything off Windows', () => {
  let loadCount = 0;
  const result = loadNativeWorkspaceAddon({
    platform: 'linux',
    env: { ECHA_WORKSPACE_FS_ADDON_PATH: 'C:\\private\\secret\\addon.node' },
    loadAddon() { loadCount++; throw new Error('must not load'); },
  });
  assert.equal(result, undefined);
  assert.equal(loadCount, 0);
});

test('Windows reports one sanitized error when the addon is missing', () => {
  const secretPath = 'C:\\users\\private\\native-key\\addon.node';
  const calls: string[] = [];
  assert.throws(
    () => loadNativeWorkspaceAddon({
      platform: 'win32',
      env: { ECHA_WORKSPACE_FS_ADDON_PATH: secretPath },
      loadAddon(path) { calls.push(path); throw new Error(`Failed to load ${path}: private credential`); },
    }),
    error => {
      assert.ok(error instanceof NativeWorkspaceUnavailableError);
      assert.equal(error.code, NATIVE_WORKSPACE_FS_UNAVAILABLE);
      const rendered = `${error.name} ${error.message} ${error.stack ?? ''} ${String(error)}`;
      assert.equal(rendered.includes(secretPath), false);
      assert.equal(rendered.includes('private credential'), false);
      return true;
    },
  );
  assert.equal(calls[0], secretPath);
  assert.equal(calls.length, 2);
});

test('Windows rejects malformed addons and sanitizes loader details', () => {
  const secretPath = 'C:\\private\\malformed-addon.node';
  assert.throws(
    () => loadNativeWorkspaceAddon({
      platform: 'win32',
      env: { ECHA_WORKSPACE_FS_ADDON_PATH: secretPath },
      loadAddon() { return { openWorkspaceRoot: () => secretPath, CancellationToken: class {} }; },
    }),
    error => {
      assert.ok(error instanceof NativeWorkspaceUnavailableError);
      assert.equal(error.message, NATIVE_WORKSPACE_FS_UNAVAILABLE);
      assert.equal(JSON.stringify({ name: error.name, message: error.message, code: error.code }).includes(secretPath), false);
      return true;
    },
  );

  class CancellationToken {
    cancel(): void {}
  }
  const malformedRoot = loadNativeWorkspaceAddon({
    platform: 'win32',
    env: { ECHA_WORKSPACE_FS_ADDON_PATH: secretPath },
    loadAddon() { return { CancellationToken, openWorkspaceRoot: () => secretPath }; },
  });
  assert.ok(malformedRoot);
  assert.throws(() => malformedRoot.openWorkspaceRoot('C:\\workspace', '1', '2'), error => {
    assert.ok(error instanceof NativeWorkspaceUnavailableError);
    assert.equal(error.message, NATIVE_WORKSPACE_FS_UNAVAILABLE);
    assert.equal((error.stack ?? '').includes(secretPath), false);
    return true;
  });
});

test('Windows loads a valid configured addon lazily and returns the typed facade', () => {
  const addon = createAddon();
  const configuredPath = 'C:\\trusted\\echa_workspace_fs.node';
  const calls: string[] = [];
  const loaded = loadNativeWorkspaceAddon({
    platform: 'win32',
    env: { ECHA_WORKSPACE_FS_ADDON_PATH: configuredPath },
    loadAddon(path) { calls.push(path); return addon; },
  });
  assert.ok(loaded);
  assert.equal(calls.length, 1);
  assert.equal(calls[0], configuredPath);
  assert.ok(loaded.openWorkspaceRoot('C:\\workspace', '1', '2'));
});

test('Windows falls back to the fixed repository build path after a configured load failure', () => {
  const configuredPath = 'C:\\missing\\addon.node';
  const calls: string[] = [];
  const addon = createAddon();
  const loaded = loadNativeWorkspaceAddon({
    platform: 'win32',
    env: { ECHA_WORKSPACE_FS_ADDON_PATH: configuredPath },
    loadAddon(path) {
      calls.push(path);
      if (path === configuredPath) throw new Error(`missing ${path}`);
      return addon;
    },
  });
  assert.ok(loaded);
  assert.equal(calls.length, 2);
  assert.equal(calls[0], configuredPath);
  assert.match(calls[1] ?? '', /native[\\/]workspace-fs[\\/]target[\\/]release[\\/]echa_workspace_fs\.node$/);
});

test('relative, UNC, and alternate-stream overrides are never loaded', () => {
  const addon = createAddon();
  for (const configuredPath of [
    'relative\\echa_workspace_fs.node',
    '\\\\server\\share\\echa_workspace_fs.node',
    'C:\\private\\echa_workspace_fs.node:secret',
  ]) {
    const calls: string[] = [];
    const loaded = loadNativeWorkspaceAddon({
      platform: 'win32',
      env: { ECHA_WORKSPACE_FS_ADDON_PATH: configuredPath },
      loadAddon(path) { calls.push(path); return addon; },
    });
    assert.ok(loaded);
    assert.notEqual(calls[0], configuredPath);
  }
});
