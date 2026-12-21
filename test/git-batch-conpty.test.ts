import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { TerminalSessions } from '../src/terminal-sessions.js';
import { supportsTerminalGitPolicy, terminalPtyExecutable } from '../src/terminal-pty.js';
import { terminalGitEnvironment } from '../src/terminal-git-env.js';
import { validateTerminalGitRepository } from '../src/terminal-git-policy.js';

test('governed Git ConPTY reconstructs the fixed policy and rejects added environment', {
  skip: process.platform !== 'win32' || !supportsTerminalGitPolicy(), timeout: 20_000
}, async () => {
  const root = mkdtempSync(join(tmpdir(), 'echa-git-conpty-policy-'));
  const git = spawnSync('where.exe', ['git.exe'], { encoding: 'utf8', windowsHide: true }).stdout.trim().split(/\r?\n/u)[0]!;
  const commands = { check: { executable: git, allowedArgs: (args: readonly string[]) =>
    args.length === 2 && args[0] === 'cat-file' && args[1] === '--batch-check' } };
  const manager = new TerminalSessions({ root, transport: 'conpty', commands, environment: terminalGitEnvironment,
    validateCwd: (cwd, signal) => validateTerminalGitRepository(cwd, git, signal) });
  const unsafe = new TerminalSessions({ root, transport: 'conpty', commands,
    environment: cwd => ({ ...terminalGitEnvironment(cwd), GIT_EXEC_PATH: cwd }) });
  try {
    assert.equal(spawnSync(git, ['init', '-q', root], { windowsHide: true }).status, 0);
    const object = spawnSync(git, ['-C', root, 'hash-object', '-w', '--stdin'], { input: 'hello', encoding: 'utf8', windowsHide: true });
    assert.equal(object.status, 0);
    const id = object.stdout.trim();
    await assert.rejects(unsafe.start({ command: 'check', args: ['cat-file', '--batch-check'] }), /SESSION_PTY_ENVIRONMENT_UNSUPPORTED/u);
    const session = await manager.start({ command: 'check', args: ['cat-file', '--batch-check'] });
    assert.equal(session.transport, 'conpty');
    manager.write(session.id, id + '\r');
    let output = '';
    for (let i = 0; i < 100; i++) {
      output = manager.get(session.id).events.map(event => event.text).join('');
      if (output.includes(id + ' blob 5')) break;
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    assert.ok(output.includes(id + ' blob 5'), 'The governed Git process must inspect the exact repository.');
    manager.stop(session.id);
  } finally {
    manager.dispose(); unsafe.dispose();
    rmSync(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
  }
});

test('Git batch-check over ConPTY handles SHA-1 and SHA-256 lines and echoes terminal input', {
  skip: process.platform !== 'win32' || !terminalPtyExecutable(), timeout: 30_000
}, async () => {
  const root = mkdtempSync(join(tmpdir(), 'echa-git-conpty-'));
  const git = spawnSync('where.exe', ['git.exe'], { encoding: 'utf8', windowsHide: true }).stdout.trim().split(/\r?\n/u)[0]!;
  const sessions = new TerminalSessions({ root, transport: 'conpty', timeoutMs: 15_000, outputBytes: 65_536,
    commands: { check: { executable: git, allowedArgs: args => args.length === 2 && args[0] === 'cat-file' && args[1] === '--batch-check' } } });
  try {
    for (const format of ['sha1', 'sha256']) {
      const repo = join(root, format); mkdirSync(repo);
      const init = spawnSync(git, ['init', '-q', '--object-format=' + format, repo], { encoding: 'utf8', windowsHide: true });
      assert.equal(init.status, 0, init.stderr);
      const object = spawnSync(git, ['-C', repo, 'hash-object', '-w', '--stdin'], { input: 'hello', encoding: 'utf8', windowsHide: true });
      assert.equal(object.status, 0, object.stderr);
      const id = object.stdout.trim();
      assert.match(id, format === 'sha1' ? /^[a-f0-9]{40}$/u : /^[a-f0-9]{64}$/u);
      const session = await sessions.start({ command: 'check', args: ['cat-file', '--batch-check'], cwd: format });
      const waitFor = async (needle: string) => {
        for (let i = 0; i < 100; i++) {
          const output = sessions.get(session.id).events.map(e => e.text).join('');
          if (output.includes(needle)) return output;
          await new Promise(resolve => setTimeout(resolve, 50));
        }
        throw new Error('GIT_PTY_OUTPUT_TIMEOUT: ' + JSON.stringify(sessions.get(session.id)));
      };
      sessions.write(session.id, id + '\r');
      const output = await waitFor(id + ' blob 5');
      assert.ok(output.includes(id), 'ConPTY can echo input as well as protocol output');
      // Direct manager test only. The owner API must reject non-hash input before writing.
      sessions.write(session.id, 'not-an-object\r');
      await waitFor('not-an-object missing');
      sessions.stop(session.id);
      for (let i = 0; i < 100 && sessions.get(session.id).state === 'running'; i++) {
        await new Promise(resolve => setTimeout(resolve, 50));
      }
      assert.equal(sessions.get(session.id).state, 'exited');
    }
  } finally { sessions.dispose(); rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); }
});
