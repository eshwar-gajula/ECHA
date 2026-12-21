import assert from 'node:assert/strict';
import test from 'node:test';
import { createHash } from 'node:crypto';
import { linkSync, mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Harness } from '../src/harness.js';
import { Store } from '../src/storage.js';
import { captureWorkspaceDirectoryIdentity } from '../src/workspace-boundary.js';
import type { ModelRegistry } from '../src/models.js';

const hash = (body: string | Buffer) => createHash('sha256').update(body).digest('hex');

test('public verification rejects hard links, indirect directories, oversized and binary files', async () => {
  const parent = mkdtempSync(join(tmpdir(), 'echa-verification-links-'));
  const root = join(parent, 'workspace');
  mkdirSync(root);
  const store = new Store(':memory:');
  const harness = new Harness(store, {} as ModelRegistry, root);
  try {
    const identity = await captureWorkspaceDirectoryIdentity(root); assert.ok(identity);
    const project = store.createProject('Verification');
    const external = join(parent, 'outside'); mkdirSync(external);
    writeFileSync(join(external, 'source.md'), 'External file');
    linkSync(join(external, 'source.md'), join(root, 'hard.md'));
    writeFileSync(join(root, 'oversized.md'), Buffer.alloc(65_537, 65));
    writeFileSync(join(root, 'binary.md'), Buffer.from([65, 0, 66]));
    writeFileSync(join(root, 'invalid-utf8.md'), Buffer.from([0xc3, 0x28]));
    writeFileSync(join(root, 'valid.md'), Buffer.alloc(65_536, 65));
    // Verify the ordinary file before introducing an uninspectable linked directory.
    const verify = async (path: string, body: string | Buffer, expected: boolean) => {
      const task = store.createTask(project.id, `Verify ${path}`);
      const lease = store.claimTaskRunLease(project.id, task.id); assert.ok(lease);
      store.setTaskWorkspaceIdentity(project.id, task.id, identity);
      const claim = { kind: 'workspace.readText' as const, path, sha256: hash(body) };
      store.setTaskWorkspaceCompletionEvidence(project.id, task.id, 'Observed source', [claim]);
      const running = store.getTask(project.id, task.id)!;
      store.transitionTask(project.id, task.id, running.revision, 'verifying');
      const result = await harness.verify(project.id, task.id, 'Review file evidence', [claim]);
      assert.equal(result.state, expected ? 'completed' : 'blocked', path);
    };
    await verify('valid.md', Buffer.alloc(65_536, 65), true);
    let linkedDirectory = false;
    try { symlinkSync(external, join(root, 'indirect'), process.platform === 'win32' ? 'junction' : 'dir'); linkedDirectory = true; }
    catch (error) {
      if (!(error instanceof Error && 'code' in error && ['EPERM', 'EACCES'].includes(String(error.code)))) throw error;
    }
    const cases: Array<[string, string | Buffer, boolean]> = [
      ['hard.md', 'External file', false], ['oversized.md', Buffer.alloc(65_537, 65), false],
      ['binary.md', Buffer.from([65, 0, 66]), false], ['invalid-utf8.md', Buffer.from([0xc3, 0x28]), false],
      ['../outside/source.md', 'External file', false],
      ...(linkedDirectory ? [['indirect/source.md', 'External file', false], ['valid.md', Buffer.alloc(65_536, 65), false]] as Array<[string, string | Buffer, boolean]> : [])
    ];
    for (const [path, body, expected] of cases) await verify(path, body, expected);
  } finally { store.close(); rmSync(parent, { recursive: true, force: true, maxRetries: 3 }); }
});
