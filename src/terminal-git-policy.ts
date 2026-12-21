import { execFile } from 'node:child_process';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { captureWorkspaceDirectoryIdentity, assertWorkspaceDirectoryIdentity } from './workspace-boundary.js';
import { assertDirectGitMetadata } from './workspace-git-diff.js';
import { terminalGitEnvironment } from './terminal-git-env.js';
export { terminalGitEnvironment } from './terminal-git-env.js';

const execute = promisify(execFile);

/** Permit ordinary repository configuration only. Git can run arbitrary commands
 * from filters, fsmonitor, diff drivers, includes and other config entries. */
export async function validateTerminalGitRepository(cwd: string, executable: string, signal: AbortSignal): Promise<void> {
  signal.throwIfAborted();
  const identity = await captureWorkspaceDirectoryIdentity(cwd);
  if (!identity) throw new Error('TERMINAL_GIT_POLICY_DENIED');
  try {
    await assertDirectGitMetadata(identity, signal);
    const { stdout } = await execute(executable, ['--no-pager', 'config', '--file', join(identity.path, '.git', 'config'),
      '--no-includes', '--null', '--list'], { cwd: identity.path, signal, timeout: 5000, maxBuffer: 65_536, windowsHide: true,
      env: { PATH: process.env.PATH ?? '', SystemRoot: process.env.SystemRoot ?? '', TEMP: process.env.TEMP ?? '', TMP: process.env.TMP ?? '',
        ...terminalGitEnvironment(identity.path) } });
    for (const item of stdout.split('\0')) {
      if (!item) continue;
      const key = item.split('\n', 1)[0]!.toLowerCase();
      if (!/^(?:core\.(?:repositoryformatversion|filemode|bare|logallrefupdates|ignorecase|precomposeunicode|symlinks|autocrlf|safecrlf)|user\.(?:name|email)|remote\.[a-z0-9._/-]+\.(?:url|fetch)|branch\.[a-z0-9._/-]+\.(?:remote|merge))$/u.test(key)) {
        throw new Error('TERMINAL_GIT_POLICY_DENIED');
      }
    }
    await assertDirectGitMetadata(identity, signal);
    await assertWorkspaceDirectoryIdentity(identity);
  } catch { signal.throwIfAborted(); throw new Error('TERMINAL_GIT_POLICY_DENIED'); }
}
