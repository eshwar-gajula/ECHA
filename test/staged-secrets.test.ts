import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { inspectStagedSecrets } from '../scripts/check-staged-secrets.js';

test('staged scan reads index bytes, rejects private files and never returns values', () => {
  const dir = mkdtempSync(join(tmpdir(), 'echa-index-scan-'));
  function git(...args: string[]) {
    const result = spawnSync('git', args, { cwd: dir, windowsHide: true });
    assert.equal(result.status, 0);
  }
  try {
    git('init', '--quiet');
    const credential = 'gh' + 'p_' + 'a'.repeat(30);
    writeFileSync(join(dir, 'example.txt'), credential); git('add', 'example.txt');
    writeFileSync(join(dir, 'example.txt'), 'clean working copy');
    writeFileSync(join(dir, '.env'), 'placeholder'); git('add', '-f', '.env');
    writeFileSync(join(dir, 'unknown.bin'), Buffer.from([0, 1, 2])); git('add', 'unknown.bin');
    const report = inspectStagedSecrets(dir);
    assert.deepEqual(report.findings.map(item => item.reason).sort(), ['credential-pattern', 'private-file', 'unreviewed-binary']);
    assert.ok(!JSON.stringify(report).includes(credential));
    git('add', 'example.txt');
    assert.ok(!inspectStagedSecrets(dir).findings.some(item => item.reason === 'credential-pattern'));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('staged scan fails closed outside a Git repository', () => {
  const dir = mkdtempSync(join(tmpdir(), 'echa-no-index-'));
  try { assert.throws(() => inspectStagedSecrets(dir), /GIT_INDEX_UNAVAILABLE/u); }
  finally { rmSync(dir, { recursive: true, force: true }); }
});

test('lockfile package names do not resemble credentials while values remain scanned', () => {
  const dir = mkdtempSync(join(tmpdir(), 'echa-index-lock-'));
  const git = (...args: string[]) => assert.equal(spawnSync('git', args, { cwd: dir, windowsHide: true }).status, 0);
  try {
    git('init', '--quiet');
    const packageKey = "'@tokenizer/" + 'token' + "': ";
    writeFileSync(join(dir, 'pnpm-lock.yaml'), 'dependencies:\n  ' + packageKey + '0.3.0\n');
    git('add', 'pnpm-lock.yaml');
    assert.deepEqual(inspectStagedSecrets(dir).findings, []);
    writeFileSync(join(dir, 'pnpm-lock.yaml'), 'dependencies:\n  ' + packageKey + 'gh' + 'p_' + 'a'.repeat(30) + '\n');
    git('add', 'pnpm-lock.yaml');
    assert.deepEqual(inspectStagedSecrets(dir).findings.map(item => item.reason), ['credential-pattern']);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('staged source scan accepts boolean flags and still detects credential literals', () => {
  const dir = mkdtempSync(join(tmpdir(), 'echa-index-flags-'));
  function git(...args: string[]) {
    assert.equal(spawnSync('git', args, { cwd: dir, windowsHide: true }).status, 0);
  }
  try {
    git('init', '--quiet');
    writeFileSync(join(dir, 'flags.ts'), 'type Input = { ' + 'token' + ': string }; const flags = { ' + 'password' + ': false, ' + 'token' + ': true };');
    git('add', 'flags.ts');
    assert.deepEqual(inspectStagedSecrets(dir).findings, []);
    writeFileSync(join(dir, 'flags.ts'), 'const flags = { password: ' + JSON.stringify('synthetic-credential-value') + ' };');
    git('add', 'flags.ts');
    assert.deepEqual(inspectStagedSecrets(dir).findings.map(item => item.reason), ['credential-pattern']);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
