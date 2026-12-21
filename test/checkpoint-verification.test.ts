import assert from 'node:assert/strict';
import { test } from 'node:test';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { checkpointCommands, inspectCheckpointWorktree } from '../scripts/checkpoint-verification.mjs';

test('checkpoint inspection rejects dirty and hidden changes in a real Git checkout', () => {
  const root = mkdtempSync(join(tmpdir(), 'echa-checkpoint-'));
  const git = (...args: string[]) => execFileSync('git', args, { cwd: root, windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'], env: Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^GIT_/iu.test(key))) }).toString().trim();
  try {
    git('init', '--quiet');
    writeFileSync(join(root, 'source.txt'), 'original');
    git('add', 'source.txt');
    git('-c', 'user.name=ECHA Test', '-c', 'user.email=test@example.invalid', '-c', 'core.hooksPath=empty-hooks', 'commit', '--quiet', '-m', 'fixture');
    assert.equal(inspectCheckpointWorktree(root).revision, git('rev-parse', 'HEAD'));
    writeFileSync(join(root, 'source.txt'), 'changed');
    assert.throws(() => inspectCheckpointWorktree(root), /CHECKPOINT_WORKTREE_DIRTY/u);
    git('update-index', '--assume-unchanged', 'source.txt');
    assert.throws(() => inspectCheckpointWorktree(root), /CHECKPOINT_HIDDEN_FILES/u);
  } finally { rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); }
});

test('checkpoint commands use installed tools and reject incomplete checkouts', async () => {
  await assert.rejects(checkpointCommands('relative'), /CHECKPOINT_ROOT_INVALID/u);
  await assert.rejects(checkpointCommands(resolve('missing-checkpoint-fixture')), /CHECKPOINT_DEPENDENCIES_OR_NATIVE_MISSING/u);
  const commands = await checkpointCommands(resolve('.'));
  assert.equal(commands.length, 7);
  assert.ok(commands.every((command: { args: string[] }) => !command.args.includes('pnpm')));
  assert.ok(commands.find((command: { name: string }) => command.name === 'web-tests')?.args.includes('--test'));
});
