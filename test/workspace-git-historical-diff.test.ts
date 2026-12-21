import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { Value } from 'typebox/value';
import { captureWorkspaceDirectoryIdentity } from '../src/workspace-boundary.js';
import { compareHistoricalText, readWorkspaceHistoricalDiff } from '../src/workspace-git-historical-diff.js';
import { gitHistoricalDiffResponse } from '../src/workspace-git-contracts.js';
import { createWorkspaceGitApi } from '../src/workspace-git-api.js';
import { Store } from '../src/storage.js';

test('bounded historical comparison preserves line numbers and newline changes', () => {
  const result = compareHistoricalText('same\r\nold\nlast', 'same\r\nnew\nlast\n');
  assert.deepEqual(result.lines.map(line => [line.kind, line.oldLine, line.newLine, line.ending]), [
    ['context', 1, 1, 'crlf'], ['removed', 2, null, 'lf'], ['removed', 3, null, 'none'],
    ['added', null, 2, 'lf'], ['added', null, 3, 'lf']
  ]);
  assert.equal(result.beforeEndsWithNewline, false); assert.equal(result.afterEndsWithNewline, true);
  assert.equal(compareHistoricalText('', '').lines.length, 0);
  assert.equal(compareHistoricalText('', 'line\n'.repeat(600)).truncated, true);
  assert.throws(() => compareHistoricalText('x\n'.repeat(1001), ''), /GIT_HISTORICAL_DIFF_TOO_LARGE/u);
});

test('historical comparison retains changed lines in large mostly unchanged files', () => {
  const prefix = Array.from({ length: 1200 }, (_, i) => `line ${i}\r\n`).join('');
  const suffix = Array.from({ length: 1200 }, (_, i) => `tail ${i}\n`).join('');
  const result = compareHistoricalText(prefix + 'old\r\n' + suffix, prefix + 'new\n' + suffix);
  assert.equal(result.truncated, true);
  assert.ok(result.lines.some(line => line.kind === 'removed' && line.oldLine === 1201 && line.text === 'old' && line.ending === 'crlf'));
  assert.ok(result.lines.some(line => line.kind === 'added' && line.newLine === 1201 && line.text === 'new' && line.ending === 'lf'));
  assert.ok(result.lines.some(line => line.kind === 'context' && line.oldLine === 1202 && line.newLine === 1202));
  assert.ok(result.lines.length <= 500);
  assert.throws(() => compareHistoricalText('old\n'.repeat(1001), 'new\n'.repeat(1001)), /GIT_HISTORICAL_DIFF_TOO_LARGE/u);
  assert.equal(compareHistoricalText(prefix, prefix).lines.length, 500);
});

test('historical comparison handles insertion and deletion after long shared prefixes', () => {
  const prefix = 'same\n'.repeat(1100), suffix = 'tail\n'.repeat(10);
  const insertion = compareHistoricalText(prefix + suffix, prefix + 'insert\n' + suffix);
  assert.ok(insertion.lines.some(line => line.kind === 'added' && line.newLine === 1101));
  const deletion = compareHistoricalText(prefix + 'insert\n' + suffix, prefix + suffix);
  assert.ok(deletion.lines.some(line => line.kind === 'removed' && line.oldLine === 1101));
  assert.ok(deletion.lines.some(line => line.kind === 'context' && line.oldLine === 1102 && line.newLine === 1101));
});

test('real Git historical diff shows a late change in a large bounded blob', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'echa-historical-large-'));
  const git = (...args: string[]) => execFileSync('git', args, { cwd: directory, windowsHide: true, stdio: 'pipe' }).toString().trim();
  try {
    git('init', '-b', 'main'); git('config', 'user.name', 'Fixture'); git('config', 'user.email', 'fixture@example.invalid');
    const prefix = 'unchanged\n'.repeat(1500), suffix = 'tail\n'.repeat(100);
    writeFileSync(join(directory, 'large.txt'), prefix + 'old\n' + suffix);
    git('add', '.'); git('commit', '-m', 'Initial');
    writeFileSync(join(directory, 'large.txt'), prefix + 'new\n' + suffix);
    git('add', '.'); git('commit', '-m', 'Change'); const head = git('rev-parse', 'HEAD');
    const identity = await captureWorkspaceDirectoryIdentity(directory); assert.ok(identity);
    const diff = await readWorkspaceHistoricalDiff(identity, new AbortController().signal, head, head, 'large.txt');
    assert.ok(Value.Check(gitHistoricalDiffResponse, diff)); assert.equal(diff.truncated, true);
    assert.ok(diff.lines.some(line => line.kind === 'removed' && line.oldLine === 1501 && line.text === 'old'));
    assert.ok(diff.lines.some(line => line.kind === 'added' && line.newLine === 1501 && line.text === 'new'));
    assert.equal(git('status', '--porcelain'), '');
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

test('real Git historical blobs are first-parent bound, private content is blocked and workspace untouched', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'echa-historical-diff-'));
  const git = (...args: string[]) => execFileSync('git', args, { cwd: directory, windowsHide: true, stdio: 'pipe' }).toString().trim();
  try {
    git('init', '-b', 'main'); git('config', 'user.name', 'Fixture'); git('config', 'user.email', 'fixture@example.invalid');
    writeFileSync(join(directory, 'app.ts'), 'first\nold\n');
    writeFileSync(join(directory, 'unsafe.txt'), 'pass' + 'word=' + 'example-sensitive-value\n');
    git('add', '.'); git('commit', '-m', 'Initial'); const first = git('rev-parse', 'HEAD');
    writeFileSync(join(directory, 'app.ts'), 'first\nnew\n'); unlinkSync(join(directory, 'unsafe.txt'));
    git('add', '-A'); git('commit', '-m', 'Update'); const head = git('rev-parse', 'HEAD');
    writeFileSync(join(directory, 'app.ts'), 'uncommitted work\n');
    const identity = await captureWorkspaceDirectoryIdentity(directory); assert.ok(identity);
    const signal = new AbortController().signal;
    const diff = await readWorkspaceHistoricalDiff(identity, signal, head, head, 'app.ts');
    assert.ok(Value.Check(gitHistoricalDiffResponse, diff)); assert.equal(diff.firstParent, first);
    assert.deepEqual(diff.lines.map(line => [line.kind, line.text]), [['context', 'first'], ['removed', 'old'], ['added', 'new']]);
    const root = await readWorkspaceHistoricalDiff(identity, signal, first, head, 'app.ts');
    assert.ok(root.lines.every(line => line.kind === 'added'));
    await assert.rejects(readWorkspaceHistoricalDiff(identity, signal, head, head, 'unsafe.txt'), /WORKSPACE_PRIVATE_CONTENT_BLOCKED/u);
    await assert.rejects(readWorkspaceHistoricalDiff(identity, signal, head, head, '../app.ts'), /GIT_HISTORICAL_DIFF_INVALID/u);
    await assert.rejects(readWorkspaceHistoricalDiff(identity, signal, head, head, 'other.ts'), /GIT_HISTORICAL_DIFF_UNAVAILABLE/u);
    await assert.rejects(readWorkspaceHistoricalDiff(identity, signal, head, first, 'app.ts'), /GIT_HISTORY_CHANGED/u);
    assert.match(git('status', '--porcelain'), /app\.ts/u);
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

test('historical diff route rejects foreign tasks and malformed inputs before opening workspace', async () => {
  const store = new Store(':memory:'); let opens = 0;
  try {
    const project = store.createProject('Project'), other = store.createProject('Other'), task = store.createTask(project.id, 'Task');
    const app = createWorkspaceGitApi(store, async () => { opens++; throw new Error('unavailable'); });
    const route = `/v1/projects/${project.id}/tasks/${task.id}/workspace/git-historical-diff`;
    const hash = 'a'.repeat(40), query = `?commit=${hash}&head=${hash}&path=app.ts`;
    assert.equal((await app.request(route.replace(project.id, other.id) + query)).status, 404);
    for (const q of ['', '?commit=bad', query + '&path=other', query + '&unknown=1']) assert.equal((await app.request(route + q)).status, 400);
    assert.equal(opens, 0); assert.equal((await app.request(route + query)).status, 503);
  } finally { store.close(); }
});
