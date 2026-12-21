import assert from 'node:assert/strict';
import { link, mkdtemp, mkdir, rm, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { scanSecretFiles, scanSecretText } from '../src/secret-leak-scan.js';

test('detects known formats and exact configured secrets without disclosing values', () => {
  const key = 'sk-' + 'a'.repeat(32);
  const fixtureValue = 'opaque-fixture-value';
  assert.deepEqual(scanSecretText('ordinary text'), []);
  const findings = scanSecretText(`key=${key}\n${fixtureValue}`, { knownSecrets: [fixtureValue] });
  assert.deepEqual(findings, ['credential-pattern', 'configured-secret']);
  assert.ok(!JSON.stringify(findings).includes(key));
  assert.ok(!JSON.stringify(findings).includes(fixtureValue));
  assert.throws(() => scanSecretText('éé', { maxFileBytes: 3 }), /TOO_LARGE/u);
  assert.throws(() => scanSecretText('', { knownSecrets: ['short'] }), /INVALID_SECRET_SCAN_OPTIONS/u);
});

test('scans explicit files and reports incomplete coverage without content or paths', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'echa-secret-scan-'));
  try {
    const key = 'ghp_' + 'a'.repeat(32);
    await writeFile(path.join(root, 'safe.log'), 'normal log');
    await writeFile(path.join(root, 'private.log'), `token: ${key}`);
    await writeFile(path.join(root, 'large.log'), 'x'.repeat(129));
    await writeFile(path.join(root, 'binary.bin'), Buffer.from([0xff, 0x00]));
    await mkdir(path.join(root, 'folder'));
    const results = await scanSecretFiles(root, ['safe.log', 'private.log', 'large.log', 'binary.bin', '../escape', 'folder', 'missing'], { maxFileBytes: 128 });
    assert.deepEqual(results, [
      { index: 0, status: 'clean', findings: [] },
      { index: 1, status: 'finding', findings: ['credential-pattern'] },
      { index: 2, status: 'unscanned', reason: 'too-large' },
      { index: 3, status: 'unscanned', reason: 'unsupported-encoding' },
      { index: 4, status: 'unscanned', reason: 'invalid-path' },
      { index: 5, status: 'unscanned', reason: 'not-regular-file' },
      { index: 6, status: 'unscanned', reason: 'unavailable' }
    ]);
    assert.ok(!JSON.stringify(results).includes(key));
    assert.ok(!JSON.stringify(results).includes(root));
    await assert.rejects(scanSecretFiles(root, Array(257).fill('safe.log')), /INVALID_SECRET_SCAN_FILES/u);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('rejects symlinked files and parent directories where the platform permits links', async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'echa-secret-links-'));
  try {
    await mkdir(path.join(root, 'real'));
    await writeFile(path.join(root, 'real', 'file.log'), 'safe');
    try {
      await symlink(path.join(root, 'real'), path.join(root, 'link'), 'junction');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EPERM') { t.skip('Link creation is unavailable'); return; }
      throw error;
    }
    assert.deepEqual(await scanSecretFiles(root, [path.join('link', 'file.log')]),
      [{ index: 0, status: 'unscanned', reason: 'invalid-path' }]);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('rejects hard links across the workspace boundary without inspecting their content', async t => {
  const fixture = await mkdtemp(path.join(os.tmpdir(), 'echa-secret-hardlink-'));
  try {
    const root = path.join(fixture, 'workspace');
    const outside = path.join(fixture, 'outside.log');
    await mkdir(root);
    await writeFile(outside, 'outside fixture content');
    try {
      await link(outside, path.join(root, 'alias.log'));
    } catch (error) {
      if (['EPERM', 'EACCES', 'ENOTSUP', 'EXDEV'].includes((error as NodeJS.ErrnoException).code ?? '')) {
        t.skip('Hard link creation is unavailable'); return;
      }
      throw error;
    }
    assert.deepEqual(await scanSecretFiles(root, ['alias.log']),
      [{ index: 0, status: 'unscanned', reason: 'invalid-path' }]);
    await rm(path.join(root, 'alias.log'));
    await writeFile(path.join(root, 'regular.log'), 'ordinary text');
    assert.deepEqual(await scanSecretFiles(root, ['regular.log']),
      [{ index: 0, status: 'clean', findings: [] }]);
  } finally { await rm(fixture, { recursive: true, force: true }); }
});
