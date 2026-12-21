import { DATABASE_SCHEMA_VERSION } from '../src/schema-version.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, mkdtempSync, rmSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { TerminalSessions } from '../src/terminal-sessions.js';
import { createApi } from '../src/api.js';
import { Store } from '../src/storage.js';

async function waitExit(sessions: TerminalSessions, id: string): Promise<ReturnType<TerminalSessions['get']>> {
  for (let attempt = 0; attempt < 100; attempt++) {
    const state = sessions.get(id);
    if (state.state !== 'starting' && state.state !== 'running') return state;
    await new Promise(resolve => setTimeout(resolve, 25));
  }
  throw new Error('SESSION_TEST_TIMEOUT');
}

test('interactive session accepts input, streams bounded output, keeps exit code and cancels', async () => {
  const root = mkdtempSync(join(tmpdir(), 'echa-session-'));
  const sessions = new TerminalSessions({ root, commands: {
    echo: { executable: process.execPath, allowedArgs: args => args.length === 2 && args[0] === '-e' && args[1] === 'process.stdin.once("data",d=>{process.stdout.write(d);process.exit(7)})' },
    idle: { executable: process.execPath, allowedArgs: args => args.length === 2 && args[0] === '-e' && args[1] === 'setInterval(()=>{},1000)' }
  }, timeoutMs: 3000, outputBytes: 128 });
  try {
    await assert.rejects(sessions.start({ command: 'other', args: [] }), /COMMAND_DENIED/);
    await assert.rejects(sessions.start({ command: 'idle', args: ['-e', 'setInterval(()=>{},1000)'], cwd: '..' }), /COMMAND_CWD_OUTSIDE_WORKSPACE/);
    const echo = await sessions.start({ command: 'echo', args: ['-e', 'process.stdin.once("data",d=>{process.stdout.write(d);process.exit(7)})'] });
    sessions.write(echo.id, 'hello\n');
    const exited = await waitExit(sessions, echo.id);
    assert.equal(exited.exitCode, 7);
    assert.ok(exited.events.some(event => event.stream === 'stdout' && event.text.includes('hello')));
    assert.ok(sessions.get(echo.id, exited.events[0]!.sequence).events.length < exited.events.length);
    const idle = await sessions.start({ command: 'idle', args: ['-e', 'setInterval(()=>{},1000)'] });
    sessions.stop(idle.id);
    const stopped = await waitExit(sessions, idle.id);
    assert.equal(stopped.state, 'interrupted');
    assert.ok(stopped.events.some(event => event.text === 'CANCELLED'));
    assert.ok(stopped.events.some(event => event.text === 'TERMINATION_UNCERTAIN'));
  } finally { sessions.dispose(); await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); }
});

test('authenticated project session inspects a Git object and rejects invalid input', async () => {
  const root = mkdtempSync(join(tmpdir(), 'echa-session-api-'));
  const store = new Store(':memory:');
  const previousRoot = process.env.ECHA_WORKSPACE_ROOT;
  let disposeApi = () => {};
  process.env.ECHA_WORKSPACE_ROOT = root;
  try {
    assert.equal(spawnSync('git', ['init', '-q', root], { encoding: 'utf8' }).status, 0);
    const objectId = spawnSync('git', ['-C', root, 'hash-object', '-w', '--stdin'], { input: 'hello', encoding: 'utf8' }).stdout.trim();
    assert.match(objectId, /^[a-f0-9]{40}$/u);
    // Git marks loose objects read-only on Windows. This object belongs to the
    // isolated test repository, so make it removable during fixture cleanup.
    if (process.platform === 'win32') chmodSync(join(root, '.git', 'objects', objectId.slice(0, 2), objectId.slice(2)), 0o666);
    const project = store.createProject('Session project');
    const sessionCredential = randomBytes(32).toString('hex');
    const app = createApi(store, sessionCredential);
    disposeApi = () => app.dispose();
    const headers = { authorization: `Bearer ${sessionCredential}`, 'content-type': 'application/json' };
    const url = `/v1/projects/${project.id}/terminal/sessions`;
    assert.equal((await app.request(url, { method: 'POST', body: JSON.stringify({ command: 'git-object-check' }) })).status, 401);
    const started = await app.request(url, { method: 'POST', headers, body: JSON.stringify({ command: 'git-object-check' }) });
    assert.equal(started.status, 201);
    const session = await started.json() as { id: string };
    const base = `${url}/${session.id}`;
    assert.equal((await app.request(`${base}/input`, { method: 'POST', headers, body: JSON.stringify({ objectId: 'not-a-hash' }) })).status, 400);
    assert.equal((await app.request(`${base}/input`, { method: 'POST', headers, body: JSON.stringify({ objectId }) })).status, 200);
    let output = '';
    for (let i = 0; i < 40; i++) {
      const response = await app.request(base, { headers });
      output = JSON.stringify(await response.json());
      if (output.includes(`${objectId} blob 5`)) break;
      await new Promise(resolve => setTimeout(resolve, 25));
    }
    assert.match(output, new RegExp(`${objectId} blob 5`));
    assert.equal((await app.request(`${base}/stop`, { method: 'POST', headers })).status, 200);
    let stopped = false;
    for (let i = 0; i < 200; i++) {
      const state = await (await app.request(base, { headers })).json() as { state: string };
      if (state.state === 'exited' || state.state === 'interrupted') { stopped = true; break; }
      await new Promise(resolve => setTimeout(resolve, 25));
    }
    assert.equal(stopped, true, 'Wait for the owned terminal child to exit before removing its workspace.');
    assert.ok(store.events(project.id, 0).some(event => event.type === 'terminal.session-started'));
  } finally {
    disposeApi();
    if (previousRoot === undefined) delete process.env.ECHA_WORKSPACE_ROOT; else process.env.ECHA_WORKSPACE_ROOT = previousRoot;
    store.close(); await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});

test('terminal session history survives restart and an old running command is interrupted without replay', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'echa-session-recovery-'));
  const database = join(directory, 'echa.db');
  const sessionId = randomUUID();
  const sessionToken = 'session-recovery-test-token-longer-than-thirty-two-chars';
  let first: Store | undefined;
  let recovered: Store | undefined;
  try {
    first = new Store(database, 'terminal-session-owner-before-restart');
    const project = first.createProject('Recovered terminal project');
    first.createTerminalSession(project.id, { id: sessionId, command: 'git-object-check', cwd: directory, ownerId: first.terminalSessionOwnerId });
    first.appendTerminalSessionEvent(project.id, sessionId, { sequence: 1, stream: 'state', text: 'STARTING', at: new Date().toISOString() });
    first.appendTerminalSessionEvent(project.id, sessionId, { sequence: 2, stream: 'stdout', text: 'saved output\n', at: new Date().toISOString() });
    first.setTerminalSessionState(project.id, sessionId, first.terminalSessionOwnerId, 'running',
      { exitCode: null, signal: null, outputTruncated: false }, { sequence: 3, stream: 'state', text: 'RUNNING', at: new Date().toISOString() });
    first.close(); first = undefined;

    recovered = new Store(database, 'terminal-session-owner-after-restart');
    assert.equal((recovered.db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version, DATABASE_SCHEMA_VERSION);
    const app = createApi(recovered, sessionToken);
    const projectId = recovered.listProjects()[0]!.id;
    const headers = { authorization: `Bearer ${sessionToken}` };
    const listResponse = await app.request(`/v1/projects/${projectId}/terminal/sessions`, { headers });
    assert.equal(listResponse.status, 200);
    const list = await listResponse.json() as { sessions: Array<{ id: string; state: string }> };
    assert.deepEqual(list.sessions.map(session => ({ id: session.id, state: session.state })), [{ id: sessionId, state: 'interrupted' }]);

    const detailResponse = await app.request(`/v1/projects/${projectId}/terminal/sessions/${sessionId}?after=1`, { headers });
    assert.equal(detailResponse.status, 200);
    const detail = await detailResponse.json() as { state: string; events: Array<{ stream: string; text: string }> };
    assert.equal(detail.state, 'interrupted');
    assert.ok(detail.events.some(event => event.stream === 'stdout' && event.text === 'saved output\n'));
    assert.ok(detail.events.some(event => event.text === 'INTERRUPTED_AFTER_RESTART'));
    assert.equal((await app.request(`/v1/projects/${projectId}/terminal/sessions/${sessionId}/input`, {
      method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify({ objectId: 'a'.repeat(40) })
    })).status, 409);
    assert.equal((await app.request(`/v1/projects/${projectId}/terminal/sessions/${sessionId}/stop`, {
      method: 'POST', headers
    })).status, 409);
    const starts = recovered.events(projectId).filter(event => event.type === 'terminal.session-started');
    assert.equal(starts.length, 1);

    const otherProject = recovered.createProject('Isolated project');
    assert.deepEqual(recovered.listTerminalSessions(otherProject.id), []);
    assert.equal((await app.request(`/v1/projects/${otherProject.id}/terminal/sessions/${sessionId}`, { headers })).status, 404);
    app.dispose();
  } finally {
    first?.close(); recovered?.close(); rmSync(directory, { recursive: true, force: true });
  }
});

test('schema 8 upgrades through schema 28 while preserving projects', () => {
  const directory = mkdtempSync(join(tmpdir(), 'echa-schema-8-'));
  const database = join(directory, 'echa.db');
  let legacy: Store | undefined;
  let upgraded: Store | undefined;
  try {
    legacy = new Store(database);
    const project = legacy.createProject('Keep me');
    legacy.db.exec(`DROP TRIGGER IF EXISTS memory_semantic_invalidate; DROP TRIGGER IF EXISTS memory_semantic_conversation_privacy; DROP TRIGGER IF EXISTS memory_semantic_message_delete; DROP TABLE IF EXISTS memory_semantic_vectors; DROP INDEX IF EXISTS memories_project_id_unique; DROP INDEX codex_runs_single_active_task; DROP INDEX codex_runs_project_task_attempt; DROP TABLE codex_runs; DROP INDEX tasks_id_project;
      DROP TABLE task_workspace_bindings; DROP TABLE project_plugins; DROP TABLE knowledge_fts; DROP TABLE IF EXISTS knowledge_semantic_chunks; DROP TABLE IF EXISTS knowledge_semantic_indexes; DROP TABLE knowledge_documents; DROP TABLE knowledge_roots; DROP TABLE memory_capture_jobs; DROP TABLE memory_preferences; DROP TABLE terminal_session_events; DROP TABLE terminal_sessions; DROP TABLE memories;
      CREATE TABLE memories(id TEXT PRIMARY KEY,project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,content TEXT NOT NULL,
      source TEXT NOT NULL,created_at TEXT NOT NULL,updated_at TEXT NOT NULL); DROP TABLE message_feedback_operations; DROP TABLE message_feedback; DROP TABLE message_attachments; DROP TABLE conversation_attachments; DROP TABLE task_run_leases; DROP TABLE task_plan_step_runs; DROP TABLE task_plan_revisions; DROP INDEX conversations_temporary_expiry; DROP INDEX conversations_project_lifecycle; DROP TRIGGER IF EXISTS active_message_search_message_insert; DROP TRIGGER IF EXISTS active_message_search_message_update; DROP TRIGGER IF EXISTS active_message_search_conversation_update; DROP TRIGGER IF EXISTS active_message_search_insert; DROP TRIGGER IF EXISTS active_message_search_delete; DROP TABLE IF EXISTS active_message_search_fts; DROP TABLE IF EXISTS active_message_search_documents; ALTER TABLE conversations DROP COLUMN expires_at; ALTER TABLE conversations DROP COLUMN is_temporary; ALTER TABLE conversations DROP COLUMN deleted_at; DROP INDEX conversations_project_archive_created; ALTER TABLE conversations DROP COLUMN archived_at; DROP TABLE message_citations; DROP INDEX IF EXISTS agent_assignment_conflict_reviews_current; DROP TABLE IF EXISTS agent_assignment_conflict_reviews; DROP TABLE IF EXISTS agent_supervisor_child_retries; DROP TABLE IF EXISTS agent_supervisor_run_child_snapshots; DROP TABLE IF EXISTS agent_assignment_attempt_counters; ALTER TABLE agent_supervisor_run_children DROP COLUMN plan_revision; DROP INDEX IF EXISTS agent_supervisor_syntheses_one_active; DROP INDEX IF EXISTS agent_supervisor_syntheses_source; DROP TABLE IF EXISTS agent_supervisor_syntheses; DROP INDEX IF EXISTS agent_supervisor_parent_recoveries_one_approved; DROP INDEX IF EXISTS agent_supervisor_parent_recoveries_source; DROP TABLE IF EXISTS agent_supervisor_parent_recoveries; DROP INDEX IF EXISTS project_artifacts_project_created; DROP TABLE IF EXISTS project_artifacts; PRAGMA user_version=8`);
    legacy.close(); legacy = undefined;
    upgraded = new Store(database);
    assert.equal((upgraded.db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version, DATABASE_SCHEMA_VERSION);
    assert.equal(upgraded.getProject(project.id)?.name, 'Keep me');
    assert.deepEqual(upgraded.db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name LIKE 'terminal_session%'").all().map(row => (row as { name: string }).name).sort(), ['terminal_session_events', 'terminal_sessions']);
  } finally { legacy?.close(); upgraded?.close(); rmSync(directory, { recursive: true, force: true }); }
});

test('terminal history prunes finalized sessions to its configured retention cap', () => {
  const store = new Store(':memory:');
  try {
    const project = store.createProject('Terminal retention');
    for (let index = 0; index < 251; index++) {
      const id = randomUUID();
      store.createTerminalSession(project.id, { id, command: 'git-object-check', cwd: 'C:\\workspace', ownerId: store.terminalSessionOwnerId });
      store.setTerminalSessionState(project.id, id, store.terminalSessionOwnerId, 'exited',
        { exitCode: 0, signal: null, outputTruncated: false }, { sequence: 1, stream: 'state', text: 'EXITED', at: new Date().toISOString() });
    }
    assert.equal((store.db.prepare('SELECT COUNT(*) AS total FROM terminal_sessions').get() as { total: number }).total, 250);
  } finally { store.close(); }
});
