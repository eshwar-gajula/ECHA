import { execFileSync } from 'node:child_process';
import { existsSync, realpathSync } from 'node:fs';
import { readdir } from 'node:fs/promises';
import { isAbsolute, join, relative, resolve } from 'node:path';

/** Resolve the selected checkout and require a clean, independent Git worktree. */
export function inspectCheckpointWorktree(directory) {
  if (typeof directory !== 'string' || !directory) throw new Error('CHECKPOINT_WORKTREE_REQUIRED');
  const root = realpathSync.native(resolve(directory));
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^GIT_/iu.test(key)));
  env.GIT_OPTIONAL_LOCKS = '0';
  const git = (...args) => execFileSync('git', ['-C', root, ...args], {
    env, encoding: 'utf8', windowsHide: true, timeout: 15_000, stdio: ['ignore', 'pipe', 'pipe']
  }).trim();
  try {
    const top = realpathSync.native(git('rev-parse', '--show-toplevel'));
    // Windows paths may differ in drive-letter or directory casing in Git output.
    if (relative(root, top) !== '' || git('status', '--porcelain=v1', '--untracked-files=all', '--ignore-submodules=none')) {
      throw new Error('CHECKPOINT_WORKTREE_DIRTY');
    }
    const flags = git('ls-files', '-v', '-z');
    if (flags.split('\0').some(entry => /^[a-zS] /u.test(entry))) throw new Error('CHECKPOINT_HIDDEN_FILES');
    const revision = git('rev-parse', '--verify', 'HEAD^{commit}');
    if (!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u.test(revision)) throw new Error('CHECKPOINT_REVISION_INVALID');
    return { root, revision };
  } catch (error) {
    if (error instanceof Error && /^CHECKPOINT_[A-Z_]+$/u.test(error.message)) throw error;
    throw new Error('CHECKPOINT_GIT_UNAVAILABLE');
  }
}

/** Invoke installed executables directly. Package-manager commands can relink a
 * shared node_modules junction and must never run in a linked checkout. */
export async function checkpointCommands(root) {
  if (!isAbsolute(root)) throw new Error('CHECKPOINT_ROOT_INVALID');
  const web = join(root, 'web');
  const rootTsc = join(root, 'node_modules/typescript/bin/tsc');
  const webTsc = join(web, 'node_modules/typescript/bin/tsc');
  const vite = join(web, 'node_modules/vite/bin/vite.js');
  const required = [rootTsc, webTsc, vite, join(root, 'node_modules/tsx'), join(web, 'node_modules/tsx'),
    join(web, 'scripts/prepare-local-speech-assets.mjs')];
  if (process.platform === 'win32') required.push(join(root, 'native/workspace-fs/target/release/echa_workspace_fs.node'),
    join(root, 'native/windows-uia/target/release/echa-windows-uia.exe'), join(root, 'native/terminal-pty/bin/echa-terminal-pty.exe'));
  if (required.some(path => !existsSync(path))) throw new Error('CHECKPOINT_DEPENDENCIES_OR_NATIVE_MISSING');
  const tests = (await readdir(join(web, 'test'))).filter(name => name.endsWith('.test.ts')).sort().map(name => join(web, 'test', name));
  if (!tests.length) throw new Error('CHECKPOINT_WEB_TESTS_MISSING');
  return [
    { name: 'root-tests', cwd: root, args: ['scripts/run-root-tests.mjs'] },
    { name: 'web-tests', cwd: web, args: ['--import', 'tsx', '--test', ...tests] },
    { name: 'root-typecheck', cwd: root, args: [rootTsc, '-p', 'tsconfig.json', '--noEmit'] },
    { name: 'web-typecheck', cwd: web, args: [webTsc, '-b', '--noEmit'] },
    { name: 'root-build', cwd: root, args: [rootTsc, '-p', 'tsconfig.json'] },
    { name: 'web-assets', cwd: web, args: ['scripts/prepare-local-speech-assets.mjs'] },
    { name: 'web-build', cwd: web, args: [vite, 'build'] }
  ];
}
