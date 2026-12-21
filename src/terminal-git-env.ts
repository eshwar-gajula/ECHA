import { basename, isAbsolute, join } from 'node:path';

/** Fixed read-only Git policy. Never accept arbitrary process environment keys. */
export function terminalGitEnvironment(cwd: string): Record<string, string> {
  return { GIT_DIR: join(cwd, '.git'), GIT_WORK_TREE: cwd, GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: process.platform === 'win32' ? 'NUL' : '/dev/null', GIT_TERMINAL_PROMPT: '0',
    GIT_NO_LAZY_FETCH: '1', GIT_NO_REPLACE_OBJECTS: '1', GIT_ATTR_NOSYSTEM: '1', GIT_PAGER: 'cat' };
}

/** Only this exact command and complete policy may use the native Git mode. */
export function isTerminalGitPolicy(executable: string, args: readonly string[], cwd: string,
  environment: Readonly<Record<string, string>> | undefined): boolean {
  if (!environment || !isAbsolute(executable) || basename(executable).toLowerCase() !== 'git.exe' ||
      args.length !== 2 || args[0] !== 'cat-file' || args[1] !== '--batch-check') return false;
  const expected = terminalGitEnvironment(cwd);
  return Object.keys(environment).length === Object.keys(expected).length &&
    Object.entries(expected).every(([key, value]) => environment[key] === value);
}
