import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runBoundedCommand } from '../src/terminal.js';
import { createApi } from '../src/api.js';
import { Store } from '../src/storage.js';

test('bounded terminal preserves exit code, blocks policy escapes, caps output and cancels long work', async () => {
  const root = mkdtempSync(join(tmpdir(), 'echa-terminal-'));
  const policy = { root, commands: { node: { executable: process.execPath, allowedArgs: (args: readonly string[]) => args[0] === '-e' && args.length === 2 } }, timeoutMs: 3000, outputBytes: 100 };
  try {
    const audit: unknown[] = [];
    const exit = await runBoundedCommand(policy, { command: 'node', args: ['-e', 'process.exit(7)'] }, new AbortController().signal, item => audit.push(item));
    assert.equal(exit.exitCode, 7); assert.equal(audit.length, 1);
    await assert.rejects(runBoundedCommand(policy, { command: 'other', args: [] }, new AbortController().signal), /COMMAND_DENIED/);
    await assert.rejects(runBoundedCommand(policy, { command: 'node', args: ['-e', '0'], cwd: '..' }, new AbortController().signal), /COMMAND_CWD_OUTSIDE_WORKSPACE/);
    const capped = await runBoundedCommand(policy, { command: 'node', args: ['-e', 'process.stdout.write("x".repeat(10000))'] }, new AbortController().signal);
    assert.equal(capped.outputTruncated, true); assert.ok(capped.stdout.length <= 100);
    const abort = new AbortController();
    const running = runBoundedCommand(policy, { command: 'node', args: ['-e', 'setInterval(() => {}, 1000)'] }, abort.signal);
    setTimeout(() => abort.abort(), 150);
    const stopped = await running;
    assert.equal(stopped.cancelled, true); assert.ok(stopped.durationMs < 3000);
  } finally { rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); }
});

test('authenticated terminal route runs fixed command and records project event', async () => {
  const root = mkdtempSync(join(tmpdir(), 'echa-terminal-api-'));
  const store = new Store(':memory:');
  process.env.ECHA_WORKSPACE_ROOT = root;
  try {
    // Git commands require a directly owned repository with safe configuration.
    const git = (...args: string[]) => execFileSync('git', args, { cwd: root, windowsHide: true, stdio: 'pipe' });
    git('init', '-b', 'main');
    git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '--allow-empty', '-m', 'Initial');
    const project = store.createProject('Terminal API');
    const token = randomBytes(32).toString('hex');
    const app = createApi(store, token);
    const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
    const denied = await app.request(`/v1/projects/${project.id}/terminal/run`, { method: 'POST', body: JSON.stringify({ command: 'node-version' }) });
    assert.equal(denied.status, 401);
    const result = await app.request(`/v1/projects/${project.id}/terminal/run`, { method: 'POST', headers, body: JSON.stringify({ command: 'node-version' }) });
    assert.equal(result.status, 200);
    const payload = await result.json() as { stdout: string; terminationUncertain: boolean; outcome: string };
    assert.match(payload.stdout, /^v\d+/);
    assert.equal(payload.terminationUncertain, false);
    assert.equal(payload.outcome, 'succeeded');
    assert.ok(store.events(project.id, 0).some(event => event.type === 'terminal.completed'));
    const withoutGrant = await app.request(`/v1/projects/${project.id}/terminal/run`, { method: 'POST', headers, body: JSON.stringify({ command: 'git-log' }) });
    assert.equal(withoutGrant.status, 403);
    const approved = await app.request(`/v1/projects/${project.id}/terminal/approvals`, { method: 'POST', headers, body: JSON.stringify({ command: 'git-log' }) });
    assert.equal(approved.status, 201);
    const grant = await approved.json() as { id: string };
    const log = await app.request(`/v1/projects/${project.id}/terminal/run`, { method: 'POST', headers, body: JSON.stringify({ command: 'git-log', approvalId: grant.id }) });
    assert.equal(log.status, 200);
    const replay = await app.request(`/v1/projects/${project.id}/terminal/run`, { method: 'POST', headers, body: JSON.stringify({ command: 'git-log', approvalId: grant.id }) });
    assert.equal(replay.status, 403);
  } finally { delete process.env.ECHA_WORKSPACE_ROOT; store.close(); rmSync(root, { recursive: true, force: true }); }
});

test('terminal approval binds project, command and cwd and is consumed once', () => {
  const store = new Store(':memory:');
  try {
    const project = store.createProject('Approved terminal');
    const other = store.createProject('Other');
    const cwd = 'C:\\workspace';
    const id = store.createTerminalApproval(project.id, 'git-log', cwd, new Date(Date.now() + 60_000).toISOString());
    assert.equal(store.consumeTerminalApproval(other.id, id, 'git-log', cwd), false);
    assert.equal(store.consumeTerminalApproval(project.id, id, 'git-status', cwd), false);
    assert.equal(store.consumeTerminalApproval(project.id, id, 'git-log', 'C:\\elsewhere'), false);
    assert.equal(store.consumeTerminalApproval(project.id, id, 'git-log', cwd), true);
    assert.equal(store.consumeTerminalApproval(project.id, id, 'git-log', cwd), false);
  } finally { store.close(); }
});
