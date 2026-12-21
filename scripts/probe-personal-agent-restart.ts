import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { createApi } from '../src/api.js';
import { personalAgentDaemonEnvironment } from '../src/personal-agent-background-daemon-manager.js';
import { Store } from '../src/storage.js';

// The seed process represents the UI client and its authenticated API host.
// It exits before the independent production daemon is restarted.
if (process.argv.includes('--seed-ui')) {
  const store = new Store(process.env.ECHA_PROBE_DB!);
  const access = process.env.ECHA_PROBE_AUTH!;
  const app = createApi(store, access);
  try {
    const project = store.createProject('Daemon restart acceptance');
    const agent = store.createPersonalAgent(project.id, { name: 'Scheduled local agent', goal: 'Return the requested report' });
    const headers = { authorization: `Bearer ${access}`, 'content-type': 'application/json', 'idempotency-key': 'schedule-once' };
    const route = `/v1/projects/${project.id}/personal-agents/${agent.id}/schedules`;
    const body = JSON.stringify({ objective: 'Write a concise scheduled report', localDateTime: '2020-01-01T00:00',
      timeZone: 'UTC', misfirePolicy: 'run_once', backgroundAllowed: true });
    const created = await app.request(route, { method: 'POST', headers, body });
    assert.equal(created.status, 201);
    const { schedule } = await created.json() as { schedule: { id: string } };
    const replay = await app.request(route, { method: 'POST', headers, body });
    assert.equal(replay.status, 200);
    assert.equal((await replay.json() as { schedule: { id: string } }).schedule.id, schedule.id);
    console.log(JSON.stringify({ projectId: project.id, agentId: agent.id, scheduleId: schedule.id }));
  } finally { app.dispose(); store.close(); }
} else {
  if (!process.argv.includes('--run-owned-processes')) throw new Error('Pass --run-owned-processes to run the isolated probe.');
  const dir = await mkdtemp(join(tmpdir(), 'echa-daemon-restart-'));
  const db = join(dir, 'state.sqlite'), access = randomBytes(32).toString('hex');
  let inferenceCalls = 0;
  // Deterministic loopback transport exercises the actual daemon, routing and
  // persistence. It provides no evidence of real model inference quality.
  const server = createServer((req, res) => {
    const send = (value: unknown) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(value)); };
    if (req.url === '/v1/models') return send({ data: [{ id: 'fixture-local', capabilities: ['chat', 'tools'] }] });
    if (req.url === '/api/show') return send({ capabilities: ['completion', 'tools'] });
    if (req.url === '/api/tags') return send({ models: [{ name: 'fixture-local', digest: 'a'.repeat(64) }] });
    if (req.url === '/v1/chat/completions' && req.method === 'POST') {
      inferenceCalls++;
      return send({ choices: [{ message: { tool_calls: [{ type: 'function', function: { name: 'task_recordCompletion',
        arguments: JSON.stringify({ evidence: 'Scheduled fixture report completed.' }) } }] } }] });
    }
    res.writeHead(404); res.end();
  });
  const children: ChildProcess[] = [];
  let store: Store | undefined;
  const waitExit = async (child: ChildProcess, ms: number) => {
    const until = Date.now() + ms;
    while (child.exitCode === null && child.signalCode === null && Date.now() < until) await delay(50);
    if (child.exitCode === null && child.signalCode === null) throw new Error('OWNED_PROCESS_EXIT_TIMEOUT');
  };
  const waitFor = async (condition: () => boolean, ms: number) => {
    const until = Date.now() + ms;
    while (!condition() && Date.now() < until) await delay(50);
    assert.ok(condition(), 'Timed out waiting for durable daemon state');
  };
  try {
    await new Promise<void>((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('FIXTURE_LISTEN_FAILED');
    store = new Store(db);
    store.setPersonalAgentDaemonEnabled(true);
    const env = personalAgentDaemonEnvironment({ ...process.env, ECHA_OLLAMA_URL: `http://127.0.0.1:${address.port}/v1` }, db);
    const launch = () => {
      const child = spawn(process.execPath, ['--import', 'tsx', resolve('src/background-daemon-main.ts')], {
        cwd: process.cwd(), env, stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true
      });
      children.push(child);
      child.on('error', () => {});
      child.stderr?.resume();
      return child;
    };
    const ui = spawn(process.execPath, ['--import', 'tsx', resolve('scripts/probe-personal-agent-restart.ts'), '--seed-ui'], {
      cwd: process.cwd(), env: { ...env, ECHA_PROBE_DB: db, ECHA_PROBE_AUTH: access }, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true
    });
    children.push(ui);
    let output = ''; ui.stdout!.on('data', chunk => { if (output.length < 1024) output += chunk.toString(); });
    ui.stderr!.resume(); ui.on('error', () => {});
    await waitExit(ui, 30_000);
    assert.equal(ui.exitCode, 0);
    const { projectId, agentId, scheduleId } = JSON.parse(output) as { projectId: string; agentId: string; scheduleId: string };
    // The UI/API seed process is now closed. Start the independent daemon.
    const first = launch();
    await waitFor(() => store!.getPersonalAgentDaemonStatus().running, 30_000);
    await waitFor(() => {
      const schedule = store!.listPersonalAgentSchedules(projectId, agentId)?.schedules.find(item => item.id === scheduleId);
      return !!schedule?.taskId && store!.getTask(projectId, schedule.taskId)?.state === 'verifying';
    }, 45_000);
    const before = store.listPersonalAgentSchedules(projectId, agentId)!.schedules.find(item => item.id === scheduleId)!;
    assert.equal(before.state, 'promoted');
    const taskId = before.taskId!;
    store.setPersonalAgentDaemonEnabled(false);
    await waitExit(first, 15_000);
    assert.equal(first.exitCode, 0);
    store.setPersonalAgentDaemonEnabled(true);
    const second = launch();
    await waitFor(() => store!.getPersonalAgentDaemonStatus().running, 30_000);
    await delay(1500);
    const after = store.listPersonalAgentSchedules(projectId, agentId)!.schedules.find(item => item.id === scheduleId)!;
    assert.equal(after.state, 'promoted'); assert.equal(after.taskId, taskId);
    const linked = store.db.prepare('SELECT count(*) AS n FROM personal_agent_tasks WHERE project_id=? AND agent_id=?').get(projectId, agentId);
    assert.equal(Number(linked?.n), 1);
    assert.equal(store.getTask(projectId, taskId)?.state, 'verifying');
    assert.equal(inferenceCalls, 1, 'Restart must not execute the same logical task again');
    const app = createApi(store, access, undefined, undefined, new (await import('../src/harness.js')).Harness(store,
      new (await import('../src/models.js')).ModelRegistry([])));
    try {
      const headers = { authorization: `Bearer ${access}`, 'content-type': 'application/json' };
      const route = `/v1/projects/${projectId}/tasks/${taskId}/verify`;
      const body = JSON.stringify({ evidence: 'Reviewed the scheduled fixture report.', manualReviewDecision: 'accept' });
      assert.equal((await app.request(route, { method: 'POST', headers, body })).status, 200);
      const duplicate = await app.request(route, { method: 'POST', headers, body });
      assert.equal(duplicate.status, 400, 'Completed task no longer accepts a personal-agent review decision');
      assert.deepEqual(await duplicate.json(), { error: 'INVALID_HUMAN_REVIEW' });
    } finally { app.dispose(); }
    assert.equal(store.getTask(projectId, taskId)?.state, 'completed');
    const completions = store.db.prepare(`SELECT count(*) AS n FROM events WHERE scope_id=? AND type='task.transitioned'
      AND json_extract(payload,'$.id')=? AND json_extract(payload,'$.to')='completed'`).get(projectId, taskId);
    assert.equal(Number(completions?.n), 1);
    store.setPersonalAgentDaemonEnabled(false);
    await waitExit(second, 15_000);
    assert.equal(second.exitCode, 0);
    console.log(JSON.stringify({ passed: true, evidence: 'production-daemon-restart', uiProcessExited: true,
      promotedSchedules: 1, linkedTasks: 1, inferenceCalls, logicalCompletions: 1, provider: 'deterministic-loopback-fixture' }));
  } finally {
    // Ask the owned daemon to release its lease before resorting to terminating
    // an owned child. No processes are selected by name or PID lookup.
    try { store?.setPersonalAgentDaemonEnabled(false); } catch { /* Continue owned-child cleanup. */ }
    for (const child of children) {
      if (child.exitCode !== null || child.signalCode !== null) continue;
      try { await waitExit(child, 5000); }
      catch { child.kill(); await waitExit(child, 3000); }
    }
    store?.close();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await rm(dir, { recursive: true, force: true });
  }
}
