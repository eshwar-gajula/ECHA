import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { link, lstat, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { test } from 'node:test';
import { cleanupStaleCodexWorkspaceSnapshots, createCodexWorkspaceSnapshot } from '../src/codex-workspace-snapshot.js';
import { captureWorkspaceDirectoryIdentity } from '../src/workspace-boundary.js';

test('Codex workspace snapshot copies bounded safe text, omits private and linked files, and disposes its temporary tree', async () => {
  const workspace = await mkdtemp(join(tmpdir(), 'echa-snapshot-source-'));
  const source = await captureWorkspaceDirectoryIdentity(workspace);
  assert.ok(source);
  const safe = 'export const answer = 42;\n';

  try {
    await mkdir(join(workspace, 'src'), { recursive: true });
    await mkdir(join(workspace, 'secrets'), { recursive: true });
    await mkdir(join(workspace, '.agents', 'skills', 'private-skill'), { recursive: true });
    await mkdir(join(workspace, '.codex', 'plugins', 'private-plugin'), { recursive: true });
    await mkdir(join(workspace, 'node_modules', 'sample'), { recursive: true });
    await writeFile(join(workspace, 'README.md'), '# Safe project notes\n');
    await writeFile(join(workspace, 'src', 'feature.ts'), safe);
    await writeFile(join(workspace, 'src', 'hardlink-source.ts'), 'export const linkTarget = true;\n');
    await writeFile(join(workspace, '.env'), 'OPENAI_API_KEY=sk-example-secret-value-1234567890\n');
    await writeFile(join(workspace, 'secrets', 'token.ts'), 'export const token = "safe-name-but-sensitive-directory";\n');
    await writeFile(join(workspace, '.agents', 'skills', 'private-skill', 'SKILL.md'), '# Must stay local\n');
    await writeFile(join(workspace, '.codex', 'plugins', 'private-plugin', 'plugin.ts'), 'export const plugin = true;\n');
    await writeFile(join(workspace, 'node_modules', 'sample', 'index.ts'), 'export const dep = true;\n');
    await writeFile(join(workspace, 'src', 'credentials.ts'), 'const api_key = "sk-12345678901234567890";\n');
    await writeFile(join(workspace, 'src', 'binary.txt'), Buffer.from([0xff, 0xfe, 0x00, 0x01]));
    await writeFile(join(workspace, 'src', 'large.ts'), Buffer.alloc(64 * 1024 + 1, 0x61));

    let hardLinkCreated = false;
    try {
      await link(join(workspace, 'src', 'hardlink-source.ts'), join(workspace, 'src', 'hardlinked.ts'));
      hardLinkCreated = true;
    } catch { /* Some Windows/filesystem configurations do not grant hard-link creation. */ }
    let symbolicLinkCreated = false;
    try {
      await symlink(join(workspace, 'src', 'feature.ts'), join(workspace, 'src', 'symlinked.ts'));
      symbolicLinkCreated = true;
    } catch { /* Symlink creation may require a Windows developer-mode privilege. */ }

    const snapshot = await createCodexWorkspaceSnapshot(source);
    try {
      assert.deepEqual([...snapshot.files.keys()].sort(), ['README.md', 'src/feature.ts']);
      assert.equal(snapshot.files.get('src/feature.ts')?.sha256, createHash('sha256').update(safe).digest('hex'));
      assert.equal(await readFile(join(snapshot.identity.path, 'src', 'feature.ts'), 'utf8'), safe);
      assert.equal(await readFile(join(snapshot.identity.path, 'README.md'), 'utf8'), '# Safe project notes\n');
      assert.ok(snapshot.omittedFiles >= 4);
      assert.equal(snapshot.files.has('.env'), false);
      assert.equal(snapshot.files.has('secrets/token.ts'), false);
      assert.equal(snapshot.files.has('.agents/skills/private-skill/SKILL.md'), false);
      assert.equal(snapshot.files.has('.codex/plugins/private-plugin/plugin.ts'), false);
      assert.equal(snapshot.files.has('node_modules/sample/index.ts'), false);
      assert.equal(snapshot.files.has('src/credentials.ts'), false);
      assert.equal(snapshot.files.has('src/binary.txt'), false);
      assert.equal(snapshot.files.has('src/large.ts'), false);
      if (hardLinkCreated) {
        assert.equal(snapshot.files.has('src/hardlink-source.ts'), false);
        assert.equal(snapshot.files.has('src/hardlinked.ts'), false);
      }
      if (symbolicLinkCreated) assert.equal(snapshot.files.has('src/symlinked.ts'), false);
    } finally {
      const snapshotPath = snapshot.identity.path;
      const markerPath = join(dirname(snapshotPath), `${basename(snapshotPath)}.echa-marker`);
      await snapshot.dispose();
      await assert.rejects(lstat(snapshotPath));
      await assert.rejects(lstat(markerPath));
    }
  } finally {
    await rm(workspace, { recursive: true, force: true });
  }
});

test('startup cleanup removes only an expired ECHA-owned snapshot with a dead owner process', async () => {
  const workspace = await mkdtemp(join(tmpdir(), 'echa-snapshot-source-'));
  try {
    await writeFile(join(workspace, 'README.md'), '# Cleanup fixture\n');
    const source = await captureWorkspaceDirectoryIdentity(workspace);
    assert.ok(source);
    const snapshot = await createCodexWorkspaceSnapshot(source);
    const snapshotPath = snapshot.identity.path;
    const markerPath = join(dirname(snapshotPath), `${basename(snapshotPath)}.echa-marker`);
    const marker = JSON.parse(await readFile(markerPath, 'utf8')) as { pid: number };
    const deadPid = 2_147_483_647;
    marker.pid = deadPid;
    await writeFile(markerPath, JSON.stringify(marker));
    const report = await cleanupStaleCodexWorkspaceSnapshots({
      now: Date.now() + 2 * 60 * 60 * 1_000,
      processIsAlive: pid => pid !== deadPid
    });
    assert.equal(report.removed, 1);
    await assert.rejects(lstat(snapshotPath));
    await assert.rejects(lstat(markerPath));
  } finally {
    await rm(workspace, { recursive: true, force: true });
  }
});

test('Codex workspace snapshot returns canonical POSIX paths with exact byte hashes', async () => {
  const workspace = await mkdtemp(join(tmpdir(), 'echa-snapshot-source-'));
  try {
    const content = 'line one\r\nline two\r\n';
    await writeFile(join(workspace, 'notes.md'), content, 'utf8');
    const source = await captureWorkspaceDirectoryIdentity(workspace);
    assert.ok(source);
    const snapshot = await createCodexWorkspaceSnapshot(source);
    try {
      assert.deepEqual([...snapshot.files.keys()], ['notes.md']);
      assert.equal(snapshot.files.get('notes.md')?.sha256, createHash('sha256').update(Buffer.from(content, 'utf8')).digest('hex'));
      assert.equal(await readFile(join(snapshot.identity.path, 'notes.md'), 'utf8'), content);
      assert.ok(![...snapshot.files.keys()].some(path => path.includes('\\')));
    } finally { await snapshot.dispose(); }
  } finally {
    await rm(workspace, { recursive: true, force: true });
  }
});
