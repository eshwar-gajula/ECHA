import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { realpath } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { createApi } from '../src/api.js';
import { Store } from '../src/storage.js';
import { TerminalSessions } from '../src/terminal-sessions.js';
import { isTerminalGitPolicy, terminalGitEnvironment } from '../src/terminal-git-env.js';
import { supportsTerminalGitPolicy } from '../src/terminal-pty.js';

test('terminal helper capability discovery rejects legacy, malformed and unsupported responses', () => {
  const helper = process.execPath;
  const check = (status: number | null, stdout: string) => supportsTerminalGitPolicy(() => ({ status, stdout }), helper);
  assert.equal(check(0, '{"type":"capabilities","version":1,"gitPolicy":true}'), true);
  assert.equal(check(1, '{"type":"capabilities","version":1,"gitPolicy":true}'), false);
  assert.equal(check(0, '{"type":"error"}'), false);
  assert.equal(check(0, '{"type":"capabilities","version":2,"gitPolicy":true}'), false);
  assert.equal(check(0, '{"type":"capabilities","version":1,"gitPolicy":false}'), false);
  assert.equal(check(0, 'x'.repeat(4097)), false);
  assert.equal(check(null, ''), false);
  assert.equal(supportsTerminalGitPolicy(() => { throw new Error('probe failed'); }, helper), false);
});

test('ConPTY Git policy accepts only the exact fixed environment and command', () => {
  const cwd = process.cwd();
  const git = process.platform === 'win32' ? join(cwd, 'git.exe') : join(cwd, 'git.exe');
  const env = terminalGitEnvironment(cwd);
  const args = ['cat-file', '--batch-check'];
  assert.equal(isTerminalGitPolicy(git, args, cwd, env), true);
  assert.equal(isTerminalGitPolicy(git, args, cwd, { ...env, GIT_EXEC_PATH: cwd }), false);
  assert.equal(isTerminalGitPolicy(git, args, cwd, { ...env, GIT_DIR: join(cwd, 'other') }), false);
  assert.equal(isTerminalGitPolicy(git, ['status'], cwd, env), false);
  assert.equal(isTerminalGitPolicy(process.execPath, args, cwd, env), false);
  const incomplete = { ...env }; delete incomplete.GIT_CONFIG_GLOBAL;
  assert.equal(isTerminalGitPolicy(git, args, cwd, incomplete), false);
});

test('ConPTY refuses a policy environment it cannot forward', async () => {
  const root = mkdtempSync(join(tmpdir(), 'echa-terminal-pty-policy-'));
  const sessions = new TerminalSessions({ root, transport: 'conpty',
    commands: { node: { executable: process.execPath, allowedArgs: () => true } },
    environment: cwd => ({ GIT_DIR: join(cwd, '.git') }) });
  try {
    // On Windows the helper is present and the unsupported policy is rejected.
    if (process.platform === 'win32') {
      await assert.rejects(sessions.start({ command: 'node', args: ['--version'] }),
        /SESSION_PTY_ENVIRONMENT_UNSUPPORTED|SESSION_PTY_UNAVAILABLE/u);
    }
  } finally { sessions.dispose(); rmSync(root, { recursive: true, force: true }); }
});

test('interactive sessions enforce validation before spawning and pass only the fixed environment', async () => {
  const root = mkdtempSync(join(tmpdir(), 'echa-terminal-policy-'));
  const script = 'process.stdout.write(process.env.ECHA_FIXED_TEST+":"+String(process.env.ECHA_PRIVATE_TEST))';
  let validated = false;
  const sessions = new TerminalSessions({ root, commands: { node: { executable: process.execPath, allowedArgs: () => true } },
    validateCwd: async cwd => { assert.equal(cwd, await realpath(root)); validated = true; },
    environment: () => { assert.equal(validated, true); return { ECHA_FIXED_TEST: 'allowed' }; } });
  const previous = process.env.ECHA_PRIVATE_TEST;
  process.env.ECHA_PRIVATE_TEST = 'private';
  try {
    const session = await sessions.start({ command: 'node', args: ['-e', script] });
    for (let i = 0; i < 200 && sessions.get(session.id).state === 'running'; i++) await delay(10);
    const result = sessions.get(session.id);
    assert.equal(result.state, 'exited');
    assert.equal(result.events.filter(event => event.stream === 'stdout').map(event => event.text).join(''), 'allowed:undefined');
  } finally {
    if (previous === undefined) delete process.env.ECHA_PRIVATE_TEST; else process.env.ECHA_PRIVATE_TEST = previous;
    sessions.dispose(); rmSync(root, { recursive: true, force: true });
  }
});

test('cancellation and disposal during validation prevent interactive process creation', async () => {
  const root = mkdtempSync(join(tmpdir(), 'echa-terminal-policy-cancel-'));
  let release!: () => void, entered!: () => void, spawned = 0;
  const enteredPromise = new Promise<void>(resolve => { entered = resolve; });
  const gate = new Promise<void>(resolve => { release = resolve; });
  const manager = new TerminalSessions({ root, commands: { node: { executable: process.execPath, allowedArgs: () => true } },
    validateCwd: async () => { entered(); await gate; }, beforeSpawn: () => { spawned++; } });
  try {
    const pending = manager.start({ command: 'node', args: ['--version'] });
    await enteredPromise; manager.dispose(); release();
    await assert.rejects(pending, /SESSION_MANAGER_DISPOSED/u);
    assert.equal(spawned, 0);
  } finally { release(); manager.dispose(); rmSync(root, { recursive: true, force: true }); }
});

test('interactive Git API refuses parent repository discovery and executable Git config', async () => {
  const root = mkdtempSync(join(tmpdir(), 'echa-terminal-git-session-'));
  const previous = process.env.ECHA_WORKSPACE_ROOT;
  const store = new Store(':memory:'), token = randomBytes(32).toString('hex'), app = createApi(store, token);
  const git = (...args: string[]) => execFileSync('git', args, { cwd: root, windowsHide: true, stdio: 'pipe' });
  try {
    git('init', '-q');
    const nested = join(root, 'nested'); mkdirSync(nested);
    const project = store.createProject('Session policy');
    const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
    const start = () => app.request(`/v1/projects/${project.id}/terminal/sessions`, {
      method: 'POST', headers, body: JSON.stringify({ command: 'git-object-check' })
    });
    process.env.ECHA_WORKSPACE_ROOT = nested;
    const parent = await start(); assert.notEqual(parent.status, 201);
    process.env.ECHA_WORKSPACE_ROOT = root;
    const marker = join(root, 'executed');
    git('config', 'filter.evil.clean', `echo unsafe > "${marker}"`);
    writeFileSync(join(root, '.gitattributes'), '*.ts filter=evil\n');
    const unsafe = await start(); assert.notEqual(unsafe.status, 201);
    assert.equal(existsSync(marker), false);
    git('config', '--unset', 'filter.evil.clean');
    const safe = await start(); assert.equal(safe.status, 201);
  } finally {
    if (previous === undefined) delete process.env.ECHA_WORKSPACE_ROOT; else process.env.ECHA_WORKSPACE_ROOT = previous;
    await app.dispose(); store.close(); rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});
