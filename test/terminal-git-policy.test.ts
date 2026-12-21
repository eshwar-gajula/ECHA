import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createApi } from '../src/api.js';
import { Store } from '../src/storage.js';

test('terminal Git commands reject executable repository config and preserve normal dirty work', async () => {
  const root = mkdtempSync(join(tmpdir(), 'echa-terminal-git-policy-'));
  const previous = process.env.ECHA_WORKSPACE_ROOT;
  const store = new Store(':memory:');
  const token = randomBytes(32).toString('hex');
  const app = createApi(store, token);
  const git = (...args: string[]) => execFileSync('git', args, { cwd: root, windowsHide: true, stdio: 'pipe' }).toString().trim();
  try {
    process.env.ECHA_WORKSPACE_ROOT = root;
    git('init', '-b', 'main');
    writeFileSync(join(root, 'app.ts'), 'old\n');
    git('add', '--', 'app.ts');
    git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-m', 'Initial');
    const head = git('rev-parse', 'HEAD');
    writeFileSync(join(root, 'app.ts'), 'user dirty work\n');
    const project = store.createProject('Terminal');
    const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
    const run = (command: string) => app.request(`/v1/projects/${project.id}/terminal/run`, {
      method: 'POST', headers, body: JSON.stringify({ command })
    });
    for (const command of ['git-status', 'git-diff-stat']) {
      const response = await run(command);
      assert.equal(response.status, 200);
      const body = await response.json() as { stdout: string; outcome: string };
      assert.equal(body.outcome, 'succeeded'); assert.match(body.stdout, /app\.ts/u);
    }
    // A clean filter can execute on status/diff. The policy must reject it
    // before Git receives either command, even when the filter is unused.
    const marker = join(root, 'executed');
    git('config', 'filter.evil.clean', `echo unsafe > "${marker}"`);
    writeFileSync(join(root, '.gitattributes'), '*.ts filter=evil\n');
    for (const command of ['git-status', 'git-diff-stat']) {
      const response = await run(command);
      assert.equal(response.status, 403);
      assert.deepEqual(await response.json(), { error: 'TERMINAL_GIT_POLICY_DENIED' });
    }
    assert.equal(existsSync(marker), false);
    assert.equal(git('rev-parse', 'HEAD'), head);
    git('config', '--unset', 'filter.evil.clean');
    git('config', 'include.path', 'malicious-config');
    assert.equal((await run('git-status')).status, 403);
    git('config', '--unset', 'include.path');
    assert.equal((await run('git-status')).status, 200);
    assert.equal(git('diff', '--cached', '--name-only'), '');
  } finally {
    await app.dispose(); store.close();
    if (previous === undefined) delete process.env.ECHA_WORKSPACE_ROOT; else process.env.ECHA_WORKSPACE_ROOT = previous;
    rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});
