import assert from 'node:assert/strict';
import { chmod, mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { test } from 'node:test';
import { resolveWorkspaceGit } from '../src/workspace-git-executable.js';

test('Git resolution excludes workspace and relative PATH entries', async () => {
  const root = await mkdtemp(join(tmpdir(), 'echa-git-executable-'));
  const workspace = join(root, 'workspace'), trusted = join(root, 'tools');
  const name = process.platform === 'win32' ? 'git.exe' : 'git';
  const original = process.env.PATH;
  try {
    await mkdir(workspace); await mkdir(trusted);
    for (const directory of [workspace, trusted]) {
      await writeFile(join(directory, name), 'fixture'); await chmod(join(directory, name), 0o755);
    }
    process.env.PATH = ['.', workspace, trusted].join(delimiter);
    assert.equal(await resolveWorkspaceGit(workspace, new AbortController().signal), await realpath(join(trusted, name)));
    process.env.PATH = ['.', workspace].join(delimiter);
    await assert.rejects(resolveWorkspaceGit(workspace, new AbortController().signal), /WORKSPACE_GIT_UNAVAILABLE/u);
    const aborted = new AbortController(); aborted.abort();
    await assert.rejects(resolveWorkspaceGit(workspace, aborted.signal));
  } finally {
    if (original === undefined) delete process.env.PATH; else process.env.PATH = original;
    await rm(root, { recursive: true, force: true });
  }
});
