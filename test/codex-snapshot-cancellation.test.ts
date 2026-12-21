import assert from 'node:assert/strict';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createCodexWorkspaceSnapshot } from '../src/codex-workspace-snapshot.js';
import { captureWorkspaceDirectoryIdentity } from '../src/workspace-boundary.js';

async function ownedMarkers() {
  const names = (await readdir(tmpdir())).filter(name => name.startsWith('echa-codex-snapshot-') && name.endsWith('.echa-marker'));
  const owned: string[] = [];
  for (const name of names) {
    try {
      const marker = JSON.parse(await readFile(join(tmpdir(), name), 'utf8')) as { pid?: number };
      if (marker.pid === process.pid) owned.push(name);
    } catch { /* Another process may be cleaning its own marker. */ }
  }
  return owned.sort();
}

test('cancelled Codex snapshots stop copying and remove their owned temporary tree', async () => {
  const root = await mkdtemp(join(tmpdir(), 'echa-cancel-snapshot-source-'));
  try {
    for (let i = 0; i < 12; i++) await writeFile(join(root, `file-${i}.ts`), 'export const x = 1;');
    const identity = await captureWorkspaceDirectoryIdentity(root); assert.ok(identity);
    const before = await ownedMarkers();
    const controller = new AbortController();
    const reason = new Error('fixture cancellation');
    controller.abort(reason);
    await assert.rejects(createCodexWorkspaceSnapshot(identity, controller.signal), error => error === reason);
    assert.deepEqual(await ownedMarkers(), before);

    // Abort deterministically after snapshot creation, during traversal.
    const mid = new AbortController();
    const originalCheck = mid.signal.throwIfAborted.bind(mid.signal);
    let checks = 0;
    mid.signal.throwIfAborted = () => {
      if (++checks === 9) mid.abort(reason);
      originalCheck();
    };
    await assert.rejects(createCodexWorkspaceSnapshot(identity, mid.signal), error => error === reason);
    assert.ok(checks >= 9);
    assert.deepEqual(await ownedMarkers(), before);
  } finally { await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); }
});
